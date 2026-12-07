//! Audit log viewer commands. The Logs page is Owner-only (owner-tier: Owner and Support, 2026-12-07), so
//! require_owner guards both, carrying AUDIT_VIEW as the permission.

use tauri::State;

use crate::audit::{self, AuditCursor, AuditPage, ChainReport};
use crate::auth::guard::require_owner;
use crate::domain::period::{DateRange, Period};
use crate::domain::permissions::Perm;
use crate::error::AppError;
use crate::error::AppResult;
use crate::state::AppState;

/// Newest-first keyset page of the audit trail.
#[tauri::command]
#[specta::specta]
pub async fn audit_page(
    state: State<'_, AppState>,
    cursor: Option<AuditCursor>,
    limit: u32,
    period: Option<Period>,
) -> AppResult<AuditPage> {
    require_owner(&state.auth, state.clock.as_ref(), Perm::AUDIT_VIEW, "audit")?;
    let range = match period {
        Some(p) => {
            let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
            p.resolve(&identity.calendar).map_err(|_| AppError::validation("PERIOD_INVALID", "bad period"))?
        }
        None => DateRange { from: None, to: None },
    };
    audit::page(&state.db.pool, cursor.as_ref(), limit, range.from.as_deref(), range.to.as_deref()).await
}

/// Re-verify every device's hash chain.
#[tauri::command]
#[specta::specta]
pub async fn audit_verify(state: State<'_, AppState>) -> AppResult<Vec<ChainReport>> {
    require_owner(&state.auth, state.clock.as_ref(), Perm::AUDIT_VIEW, "audit")?;
    audit::verify(&state.db.pool).await
}
