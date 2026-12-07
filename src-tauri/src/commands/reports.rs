//! Reports (doc §5). Everything needs `REPORT_SALES`. **Profit and cost-of-goods figures are owner-tier only**
//! (Owner/Support; owner's decision, 2026-12-07): `Manager`/`Admin` no longer see them. Expense figures
//! (operating expenses, stock write-offs, dead-stock-at-cost) still need `REPORT_FINANCIAL` + `VIEW_COST`.
//! Fields the viewer may not see come back empty. `rebuild_derived` (Settings → Maintenance) needs
//! `SETTINGS_MANAGE`.

use tauri::{AppHandle, State};

use super::{emit_changed, session, write_ctx};
use crate::auth::guard::require;
use crate::db::repo::reports::{
    self, BatchSellThrough, CashVarianceReport, HourlySalesRow, PeriodReport, RebuildReport, ReportDevice,
    ReturnsReport, SalesByRow, SalesDimension, StaffPerformanceRow, StockHealthReport, TrendPoint, TrendSeries,
    VoidReport,
};
use crate::domain::period::{Granularity, Period};
use crate::domain::permissions::{Perm, ReportAccess, report_access};
use crate::error::{AppError, AppResult};
use crate::state::AppState;

/// Require `REPORT_SALES`, then resolve what this viewer may see: profit/cost (owner-tier) and expenses
/// (`REPORT_FINANCIAL` + `VIEW_COST`).
fn report_view(state: &AppState) -> AppResult<ReportAccess> {
    require(&state.auth, state.clock.as_ref(), Perm::REPORT_SALES, "reports", None)?;
    let s = session(state)?;
    Ok(report_access(&s.role_name, s.perms))
}

#[tauri::command]
#[specta::specta]
pub async fn report_summary(
    state: State<'_, AppState>,
    period: Period,
    device_id: Option<String>,
    compare: bool,
) -> AppResult<PeriodReport> {
    let view = report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    let r = reports::report(&state.db.pool, &identity.calendar, &period, device_id.as_deref(), compare).await?;
    Ok(PeriodReport { current: r.current.masked(view), previous: r.previous.map(|p| p.masked(view)) })
}

#[tauri::command]
#[specta::specta]
pub async fn report_trend(
    state: State<'_, AppState>,
    period: Period,
    device_id: Option<String>,
    granularity: Granularity,
    compare: bool,
) -> AppResult<TrendSeries> {
    let view = report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    let mut s =
        reports::trend_series(&state.db.pool, &identity.calendar, &period, device_id.as_deref(), granularity, compare)
            .await?;
    if !view.profit || !view.financial {
        let hide = |rows: &mut Vec<TrendPoint>| {
            for r in rows {
                if !view.profit {
                    r.sales_cost = None; // a cost figure
                }
                if !view.financial {
                    r.expenses = None;
                }
            }
        };
        hide(&mut s.current);
        if let Some(p) = s.previous.as_mut() {
            hide(p);
        }
    }
    Ok(s)
}

/// Units only (no cost), so `REPORT_SALES` is enough.
#[tauri::command]
#[specta::specta]
pub async fn report_batch_sell_through(state: State<'_, AppState>) -> AppResult<Vec<BatchSellThrough>> {
    report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    reports::batch_sell_through(&state.db.pool, &identity.store_id, 12).await
}

#[tauri::command]
#[specta::specta]
pub async fn report_sales_by(
    state: State<'_, AppState>,
    period: Period,
    device_id: Option<String>,
    dimension: SalesDimension,
) -> AppResult<Vec<SalesByRow>> {
    let view = report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    let mut rows =
        reports::sales_by(&state.db.pool, &identity.calendar, &period, device_id.as_deref(), dimension).await?;
    if !view.profit {
        for r in &mut rows {
            r.cost = None;
        }
    }
    Ok(rows)
}

#[tauri::command]
#[specta::specta]
pub async fn report_voids(
    state: State<'_, AppState>,
    period: Period,
    device_id: Option<String>,
) -> AppResult<VoidReport> {
    report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    reports::voids(&state.db.pool, &identity.calendar, &period, device_id.as_deref()).await
}

#[tauri::command]
#[specta::specta]
pub async fn report_devices(state: State<'_, AppState>) -> AppResult<Vec<ReportDevice>> {
    report_view(&state)?;
    reports::devices(&state.db.pool).await
}

/// Settings → Maintenance: recompute every derived table from the base tables.
#[tauri::command]
#[specta::specta]
pub async fn rebuild_derived(app: AppHandle, state: State<'_, AppState>) -> AppResult<RebuildReport> {
    let actor = require(&state.auth, state.clock.as_ref(), Perm::SETTINGS_MANAGE, "maintenance", None)?;
    let r = reports::rebuild_derived(&state.db, &write_ctx(&state)?, &actor).await?;
    emit_changed(&app, &["orders", "products", "stock_movements", "customers", "quick_sale_links", "audit_logs"]);
    Ok(r)
}

#[tauri::command]
#[specta::specta]
pub async fn report_staff_performance(
    state: State<'_, AppState>,
    period: Period,
    device_id: Option<String>,
) -> AppResult<Vec<StaffPerformanceRow>> {
    report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    reports::staff_performance(&state.db.pool, &identity.calendar, &period, device_id.as_deref()).await
}

#[tauri::command]
#[specta::specta]
pub async fn report_returns(
    state: State<'_, AppState>,
    period: Period,
    device_id: Option<String>,
) -> AppResult<ReturnsReport> {
    report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    reports::returns_summary(&state.db.pool, &identity.calendar, &period, device_id.as_deref()).await
}

#[tauri::command]
#[specta::specta]
pub async fn report_hourly_sales(
    state: State<'_, AppState>,
    period: Period,
    device_id: Option<String>,
) -> AppResult<Vec<HourlySalesRow>> {
    report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    reports::hourly_sales(&state.db.pool, &identity.calendar, &period, device_id.as_deref()).await
}

#[tauri::command]
#[specta::specta]
pub async fn report_stock_health(state: State<'_, AppState>, dead_days: Option<u32>) -> AppResult<StockHealthReport> {
    // Dead-stock value is a cost valuation, not profit: it stays on the financial gate (unchanged).
    let view = report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    let today = identity.calendar.business_date(state.clock.now()).format("%Y-%m-%d").to_string();
    reports::stock_health(
        &state.db.pool,
        &identity.store_id,
        &today,
        dead_days.unwrap_or(30).max(1) as i64,
        view.financial,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn report_cash_variance(
    state: State<'_, AppState>,
    period: Period,
    device_id: Option<String>,
) -> AppResult<CashVarianceReport> {
    report_view(&state)?;
    let identity = state.identity()?.ok_or(AppError::NotInitialized)?;
    reports::cash_variance(&state.db.pool, &identity.calendar, &period, device_id.as_deref()).await
}
