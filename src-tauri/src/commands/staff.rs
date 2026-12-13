//! Staff directory & management (doc §3.5).
//! Every signed-in member can view the directory (Owner accounts are hidden from non-owners) and edit
//! their own name/language/PIN; only the Owner can create or edit other staff accounts.

use tauri::{AppHandle, State};

use super::{emit_changed, session, write_ctx};
use crate::auth::guard::Actor;
use crate::db::repo::staff::{self, NewStaff, Role, StaffInput, StaffMember};
use crate::db::repo::staff_sales::{self, StaffSales};
use crate::domain::permissions::{OWNER_ROLE, Perm};
use crate::error::{AppError, AppResult};
use crate::state::AppState;

const STAFF_TABLES: [&str; 2] = ["staff", "audit_logs"];

fn owner_only(state: &AppState) -> AppResult<Actor> {
    let sess = session(state)?;
    if sess.role_name != OWNER_ROLE {
        return Err(AppError::Forbidden { perm: Perm::USER_MANAGE });
    }
    Ok(Actor { staff_id: sess.staff_id, approved_by: None })
}

#[tauri::command]
#[specta::specta]
pub async fn list_staff(state: State<'_, AppState>) -> AppResult<Vec<StaffMember>> {
    let sess = session(&state)?;
    let mut list = staff::list(&state.db.pool).await?;
    if sess.role_name != OWNER_ROLE {
        list.retain(|m| m.role_name != OWNER_ROLE);
    }
    Ok(list)
}

#[tauri::command]
#[specta::specta]
pub async fn list_roles(state: State<'_, AppState>) -> AppResult<Vec<Role>> {
    session(&state)?;
    staff::roles(&state.db.pool).await
}

#[tauri::command]
#[specta::specta]
pub async fn create_staff(app: AppHandle, state: State<'_, AppState>, input: NewStaff) -> AppResult<StaffMember> {
    let actor = owner_only(&state)?;
    let m = staff::create(&state.db, &write_ctx(&state)?, &actor, &state.auth.hasher, &input).await?;
    emit_changed(&app, &STAFF_TABLES);
    Ok(m)
}

#[tauri::command]
#[specta::specta]
pub async fn update_staff(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    input: StaffInput,
) -> AppResult<StaffMember> {
    let sess = session(&state)?;
    let actor = Actor { staff_id: sess.staff_id.clone(), approved_by: None };
    let m = if sess.role_name == OWNER_ROLE {
        staff::update(&state.db, &write_ctx(&state)?, &actor, &id, &input).await?
    } else if id == sess.staff_id {
        staff::update_self(&state.db, &write_ctx(&state)?, &actor, &id, &input).await?
    } else {
        return Err(AppError::Forbidden { perm: Perm::USER_MANAGE });
    };
    emit_changed(&app, &STAFF_TABLES);
    Ok(m)
}

#[tauri::command]
#[specta::specta]
pub async fn reset_staff_pin(app: AppHandle, state: State<'_, AppState>, id: String, pin: String) -> AppResult<()> {
    let sess = session(&state)?;
    if sess.role_name != OWNER_ROLE && id != sess.staff_id {
        return Err(AppError::Forbidden { perm: Perm::USER_MANAGE });
    }
    let actor = Actor { staff_id: sess.staff_id, approved_by: None };
    staff::reset_pin(&state.db, &write_ctx(&state)?, &actor, &state.auth.hasher, &id, &pin).await?;
    emit_changed(&app, &STAFF_TABLES);
    Ok(())
}

/// One person's daily sales for the chart plus their week, month and year totals (Staff → ⋮ → Sales performance).
#[tauri::command]
#[specta::specta]
pub async fn staff_sales(state: State<'_, AppState>, id: String) -> AppResult<StaffSales> {
    let sess = session(&state)?;
    if sess.role_name != OWNER_ROLE && id != sess.staff_id {
        return Err(AppError::Forbidden { perm: Perm::USER_MANAGE });
    }
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    let today = identity.calendar.business_date(state.clock.now());
    staff_sales::sales(&state.db.pool, &identity.calendar, today, &id).await
}
