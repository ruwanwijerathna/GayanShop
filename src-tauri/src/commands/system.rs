//! System information, status and health commands.

use serde::Serialize;
use specta::Type;
use tauri::State;

use crate::auth::guard::require_owner;
use crate::auth::session::SessionInfo;
use crate::db::integrity::{self, IntegrityReport};
use crate::domain::permissions::Perm;
use crate::error::AppResult;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Type)]
pub struct AppInfo {
    pub app_version: String,
    /// Latest applied migration version.
    #[specta(type = specta_typescript::Number)]
    pub schema_version: i64,
    pub data_dir: String,
}

/// Version and storage information for the counter dashboard, which is the Owner's (owner's decision,
/// 2026-12-05).
#[tauri::command]
#[specta::specta]
pub async fn app_info(state: State<'_, AppState>) -> AppResult<AppInfo> {
    require_owner(&state.auth, state.clock.as_ref(), Perm::SETTINGS_MANAGE, "diagnostics")?;
    Ok(AppInfo {
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
        schema_version: state.db.schema_version().await?,
        data_dir: state.data_dir.display().to_string(),
    })
}

/// SQLite quick_check plus the schema's integrity probes (ARCHITECTURE §13.2), shown on the Owner's counter
/// dashboard.
#[tauri::command]
#[specta::specta]
pub async fn integrity_check(state: State<'_, AppState>) -> AppResult<IntegrityReport> {
    require_owner(&state.auth, state.clock.as_ref(), Perm::SETTINGS_MANAGE, "diagnostics")?;
    integrity::check(&state.db.pool).await
}

#[derive(Debug, Clone, Serialize, Type)]
pub struct AppStatus {
    pub initialized: bool,
    pub store_name: Option<String>,
    pub device_code: Option<String>,
    pub session: Option<SessionInfo>,
    /// A counter that joined the store and hasn't pulled its history yet (doc §6.2): the till stays closed.
    pub bootstrap_pending: bool,
    /// A restored backup awaits recovery (Block 4.1): the recovery screen replaces the login.
    pub restore_pending: bool,
}

/// What the shell needs to route: first-run wizard, login, or the app.
#[tauri::command]
#[specta::specta]
pub async fn app_status(state: State<'_, AppState>) -> AppResult<AppStatus> {
    let identity = state.identity()?;
    let session = state.auth.sessions.active(state.clock.now(), state.auth.idle_lock);
    Ok(AppStatus {
        initialized: identity.is_some(),
        store_name: identity.as_ref().map(|i| i.store_name.clone()),
        device_code: identity.as_ref().map(|i| i.device_code.clone()),
        session: session.as_ref().map(SessionInfo::from),
        bootstrap_pending: crate::sync::bootstrap::is_pending(&state.db).await?,
        restore_pending: crate::restore::pending(&state.db.pool).await?.is_some(),
    })
}

/// Today's business date on this counter (store calendar, day cutoff), the default for report periods.
#[tauri::command]
#[specta::specta]
pub async fn business_today(state: State<'_, AppState>) -> AppResult<String> {
    super::session(&state)?;
    Ok(super::write_ctx(&state)?.business_date)
}
