//! Cash-session commands (doc §3.4). The Cash page is the Owner's alone (owner's decision, 2026-12-05):
//! opening and closing sessions, pay-ins and pay-outs, no-sale, shift history and X/Z-reports all go through
//! [`require_owner`]. Two commands serve the till instead: `current_cash_session`, and
//! `ensure_cash_session`, which opens a zero-float session when the counter has none (owner's decision,
//! 2026-12-06), so staff can always sell and the Owner counts and closes the shift later.

use tauri::{AppHandle, State};

use super::{emit_changed, session, write_ctx};
use crate::auth::guard::{require, require_owner};
use crate::db::repo::cash::{
    self, CashSession, CloseInput, DrawerMovementInput, HistoryFilter, OpenSessionInput, SessionHistory, ZReport,
};
use crate::domain::permissions::Perm;
use crate::error::{AppError, AppResult};
use crate::state::AppState;

/// The approval target for drawer actions (what the supervisor approves).
pub const DRAWER_TARGET: &str = "cash_drawer";

fn device_id(state: &AppState) -> AppResult<String> {
    Ok(state.identity()?.ok_or(AppError::NotInitialized)?.device_id)
}

/// This counter's open session, if any (any logged-in staff member: the till needs it).
#[tauri::command]
#[specta::specta]
pub async fn current_cash_session(state: State<'_, AppState>) -> AppResult<Option<CashSession>> {
    session(&state)?;
    cash::current(&state.db.pool, &device_id(&state)?).await
}

/// The till's session on this counter, opening one with a zero float if none is open (anyone who may sell).
/// Idempotent: never a second open session, however often or concurrently it is called.
#[tauri::command]
#[specta::specta]
pub async fn ensure_cash_session(app: AppHandle, state: State<'_, AppState>) -> AppResult<CashSession> {
    let actor = require(&state.auth, state.clock.as_ref(), Perm::SALE_CREATE, "cash_session", None)?;
    let ctx = write_ctx(&state)?;
    let was_open = cash::current(&state.db.pool, &ctx.device_id).await?.is_some();
    let session = cash::ensure_open(&state.db, &ctx, &actor).await?;
    if !was_open {
        emit_changed(&app, &["cash_sessions", "audit_logs"]);
    }
    Ok(session)
}

#[tauri::command]
#[specta::specta]
pub async fn open_cash_session(
    app: AppHandle,
    state: State<'_, AppState>,
    input: OpenSessionInput,
) -> AppResult<CashSession> {
    let actor = require_owner(&state.auth, state.clock.as_ref(), Perm::CASH_SESSION_MANAGE, "cash_session")?;
    let opened = cash::open(&state.db, &write_ctx(&state)?, &actor, input.opening_float).await?;
    emit_changed(&app, &["cash_sessions", "audit_logs"]);
    Ok(opened)
}

/// Pay-in or pay-out with a reason; returns the updated X-report.
#[tauri::command]
#[specta::specta]
pub async fn cash_drawer_movement(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DrawerMovementInput,
    approval_id: Option<String>,
) -> AppResult<ZReport> {
    // Kept for the IPC signature: a supervisor's approval no longer lets anyone but the Owner do this.
    let _ = approval_id;
    let actor = require_owner(&state.auth, state.clock.as_ref(), Perm::CASH_PAY_IN_OUT, DRAWER_TARGET)?;
    let ctx = write_ctx(&state)?;
    let report = cash::drawer_movement(&state.db, &ctx, &actor, input.kind, input.amount, &input.reason).await?;
    state.printer.notify();
    emit_changed(&app, &["cash_sessions", "cash_movements", "audit_logs"]);
    Ok(report)
}

/// Open the drawer without a sale.
#[tauri::command]
#[specta::specta]
pub async fn no_sale(
    app: AppHandle,
    state: State<'_, AppState>,
    reason: String,
    approval_id: Option<String>,
) -> AppResult<()> {
    // Kept for the IPC signature: a supervisor's approval no longer lets anyone but the Owner do this.
    let _ = approval_id;
    let actor = require_owner(&state.auth, state.clock.as_ref(), Perm::DRAWER_NO_SALE, DRAWER_TARGET)?;
    cash::no_sale(&state.db, &write_ctx(&state)?, &actor, &reason).await?;
    state.printer.notify();
    emit_changed(&app, &["cash_movements", "audit_logs"]);
    Ok(())
}

/// Count and close; returns the Z-report (also queued for printing).
#[tauri::command]
#[specta::specta]
pub async fn close_cash_session(app: AppHandle, state: State<'_, AppState>, input: CloseInput) -> AppResult<ZReport> {
    let actor = require_owner(&state.auth, state.clock.as_ref(), Perm::CASH_SESSION_MANAGE, "cash_session")?;
    let report = cash::close(&state.db, &write_ctx(&state)?, &actor, &input).await?;
    state.printer.notify();
    emit_changed(&app, &["cash_sessions", "audit_logs"]);
    Ok(report)
}

/// This counter's recent sessions.
#[tauri::command]
#[specta::specta]
pub async fn list_cash_sessions(state: State<'_, AppState>, limit: u32) -> AppResult<Vec<CashSession>> {
    require_owner(&state.auth, state.clock.as_ref(), Perm::REPORT_SALES, "reports")?;
    cash::list(&state.db.pool, &device_id(&state)?, limit).await
}

/// Shift history (Today | History), every counter's: the Cash page is the owner's.
#[tauri::command]
#[specta::specta]
pub async fn cash_history(state: State<'_, AppState>, filter: HistoryFilter, limit: u32) -> AppResult<SessionHistory> {
    require_owner(&state.auth, state.clock.as_ref(), Perm::REPORT_SALES, "reports")?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    cash::history(&state.db.pool, &filter, (&identity.device_id, &identity.device_code), true, limit).await
}

/// Z-report of a closed session, or X-report of the open one (the owner's, like the rest of the Cash page).
#[tauri::command]
#[specta::specta]
pub async fn cash_session_report(state: State<'_, AppState>, session_id: String) -> AppResult<ZReport> {
    require_owner(&state.auth, state.clock.as_ref(), Perm::REPORT_SALES, "reports")?;
    let now = write_ctx(&state)?.now;
    let mut conn = state.db.pool.acquire().await?;
    cash::z_report(&mut conn, &session_id, &now).await
}

/// Print a closed session's Z-report again (the owner's).
#[tauri::command]
#[specta::specta]
pub async fn reprint_z_report(app: AppHandle, state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    let actor = require_owner(&state.auth, state.clock.as_ref(), Perm::REPRINT_RECEIPT, "z_report")?;
    cash::reprint_z(&state.db, &write_ctx(&state)?, &actor, &session_id).await?;
    state.printer.notify();
    emit_changed(&app, &["audit_logs"]);
    Ok(())
}
