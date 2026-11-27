//! Stock operations (doc §3.1, §5): damage (`STOCK_DAMAGE`), adjustments and counts (`STOCK_ADJUST`), both
//! approvable with a supervisor's PIN; movement history, valuation and oversold layers need `REPORT_FINANCIAL`
//! (they show cost).

use tauri::{AppHandle, State};

use super::{emit_changed, session, store_id, write_ctx};
use crate::auth::guard::require;
use crate::db::repo::inventory::{
    self, AdjustmentInput, CountInput, CountResult, DamageInput, MovementCursor, MovementPage, OversoldLayer,
    StockChange, StockValuation,
};
use crate::domain::permissions::{OWNER_ROLE, Perm};
use crate::error::AppResult;
use crate::state::AppState;

/// The approval target for stock writes (what the supervisor approves).
pub const STOCK_TARGET: &str = "stock";
const STOCK_TABLES: [&str; 4] = ["stock_movements", "batches", "batch_items", "audit_logs"];

#[tauri::command]
#[specta::specta]
pub async fn record_damage(
    app: AppHandle,
    state: State<'_, AppState>,
    input: DamageInput,
    approval_id: Option<String>,
) -> AppResult<StockChange> {
    let actor = require(&state.auth, state.clock.as_ref(), Perm::STOCK_DAMAGE, STOCK_TARGET, approval_id.as_deref())?;
    let change = inventory::damage(&state.db, &write_ctx(&state)?, &actor, &input).await?;
    emit_changed(&app, &STOCK_TABLES);
    Ok(change)
}

#[tauri::command]
#[specta::specta]
pub async fn adjust_stock(
    app: AppHandle,
    state: State<'_, AppState>,
    input: AdjustmentInput,
    approval_id: Option<String>,
) -> AppResult<StockChange> {
    let actor = require(&state.auth, state.clock.as_ref(), Perm::STOCK_ADJUST, STOCK_TARGET, approval_id.as_deref())?;
    let change = inventory::adjust(&state.db, &write_ctx(&state)?, &actor, &input).await?;
    emit_changed(&app, &STOCK_TABLES);
    Ok(change)
}

#[tauri::command]
#[specta::specta]
pub async fn record_stock_count(
    app: AppHandle,
    state: State<'_, AppState>,
    input: CountInput,
    approval_id: Option<String>,
) -> AppResult<CountResult> {
    let actor = require(&state.auth, state.clock.as_ref(), Perm::STOCK_ADJUST, STOCK_TARGET, approval_id.as_deref())?;
    let result = inventory::count(&state.db, &write_ctx(&state)?, &actor, &input).await?;
    emit_changed(&app, &STOCK_TABLES);
    Ok(result)
}

/// Write off what a received batch still holds, so it can be closed (`STOCK_ADJUST` and `BATCH_MANAGE`).
#[tauri::command]
#[specta::specta]
pub async fn write_off_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    batch_id: String,
    note: String,
) -> AppResult<Vec<StockChange>> {
    require(&state.auth, state.clock.as_ref(), Perm::BATCH_MANAGE, "batches", None)?;
    let actor = require(&state.auth, state.clock.as_ref(), Perm::STOCK_ADJUST, STOCK_TARGET, None)?;
    let changes = inventory::write_off_batch(&state.db, &write_ctx(&state)?, &actor, &batch_id, &note).await?;
    emit_changed(&app, &STOCK_TABLES);
    Ok(changes)
}

#[tauri::command]
#[specta::specta]
pub async fn stock_movements(
    state: State<'_, AppState>,
    product_id: String,
    batch_item_id: Option<String>,
    cursor: Option<MovementCursor>,
    limit: u32,
) -> AppResult<MovementPage> {
    require(&state.auth, state.clock.as_ref(), Perm::REPORT_FINANCIAL, "reports", None)?;
    inventory::movements(&state.db.pool, &product_id, batch_item_id.as_deref(), cursor.as_ref(), limit).await
}

fn cost_plus_10(cost: i64) -> i64 {
    cost.saturating_add((cost.saturating_add(5)) / 10)
}

/// For non-Owner roles (e.g. Manager), replace "At today's prices" with cost + 10% everywhere so true
/// retail totals and margins remain visible to the Owner only.
fn mask_retail_to_cost_plus_10(v: &mut StockValuation) {
    for g in &mut v.by_category {
        g.value_at_retail = cost_plus_10(g.value_at_cost);
    }
    for g in &mut v.by_batch {
        g.value_at_retail = cost_plus_10(g.value_at_cost);
    }
    v.value_at_retail = if v.by_category.is_empty() {
        cost_plus_10(v.value_at_cost)
    } else {
        v.by_category.iter().map(|g| g.value_at_retail).sum()
    };
}

/// `as_of` = a business date (`YYYY-MM-DD`), or `None` for now.
#[tauri::command]
#[specta::specta]
pub async fn stock_valuation(state: State<'_, AppState>, as_of: Option<String>) -> AppResult<StockValuation> {
    require(&state.auth, state.clock.as_ref(), Perm::REPORT_FINANCIAL, "reports", None)?;
    let mut v = inventory::valuation(&state.db.pool, &store_id(&state)?, as_of.as_deref()).await?;
    if session(&state)?.role_name != OWNER_ROLE {
        mask_retail_to_cost_plus_10(&mut v);
    }
    Ok(v)
}

#[tauri::command]
#[specta::specta]
pub async fn oversold_layers(state: State<'_, AppState>, id: Option<String>) -> AppResult<Vec<OversoldLayer>> {
    let _ = id;
    require(&state.auth, state.clock.as_ref(), Perm::REPORT_FINANCIAL, "reports", None)?;
    inventory::oversold(&state.db.pool, &store_id(&state)?).await
}

/// Clears stock to 0 for the specified products (or all products if empty).
#[tauri::command]
#[specta::specta]
pub async fn clear_product_stock(
    app: AppHandle,
    state: State<'_, AppState>,
    product_ids: Vec<String>,
) -> AppResult<u32> {
    let actor = require(&state.auth, state.clock.as_ref(), Perm::STOCK_ADJUST, STOCK_TARGET, None)?;
    let cleared = inventory::clear_stock(&state.db, &write_ctx(&state)?, &actor, &product_ids).await?;
    emit_changed(&app, &STOCK_TABLES);
    emit_changed(&app, &["products"]);
    Ok(cleared)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::inventory::ValuationGroup;

    #[test]
    fn non_owner_retail_is_masked_to_cost_plus_10_percent() {
        let mut v = StockValuation {
            as_of: None,
            total_units: 10,
            value_at_cost: 100_000,
            value_at_retail: 150_000,
            by_category: vec![
                ValuationGroup {
                    id: None,
                    label: String::new(),
                    units: 4,
                    value_at_cost: 40_000,
                    value_at_retail: 65_000,
                },
                ValuationGroup {
                    id: Some("c1".into()),
                    label: "DSI".into(),
                    units: 6,
                    value_at_cost: 60_000,
                    value_at_retail: 85_000,
                },
            ],
            by_batch: vec![],
            negative_layers: 0,
        };
        mask_retail_to_cost_plus_10(&mut v);
        assert_eq!(v.value_at_retail, 110_000);
        assert_eq!(v.by_category[0].value_at_retail, 44_000);
        assert_eq!(v.by_category[1].value_at_retail, 66_000);
    }
}
