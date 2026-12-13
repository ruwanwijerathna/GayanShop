import type { ReportPrintPayload } from "@/components/receipt/types";
import type {
  CashVarianceReport,
  FinancialSummary_Serialize as FinancialSummary,
  HourlySalesRow,
  ReturnsReport_Serialize as ReturnsReport,
  StaffPerformanceRow_Serialize as StaffPerformanceRow,
  StockHealthReport_Serialize as StockHealthReport,
} from "@/db/bindings";
import { scaleDisplayInt } from "@/lib/displayFactor";

function scaleNullable(v: number | null, pct: number, role: string | null | undefined): number | null {
  return v === null ? null : scaleDisplayInt(v, pct, role);
}

export function scaleFinancialSummary(
  s: FinancialSummary,
  pct: number,
  role: string | null | undefined,
): FinancialSummary {
  return {
    ...s,
    void_value: scaleDisplayInt(s.void_value, pct, role),
    gross_sales: scaleDisplayInt(s.gross_sales, pct, role),
    discounts: scaleDisplayInt(s.discounts, pct, role),
    net_sales: scaleDisplayInt(s.net_sales, pct, role),
    tax_collected: scaleDisplayInt(s.tax_collected, pct, role),
    avg_basket: scaleDisplayInt(s.avg_basket, pct, role),
    quick_sale_net: scaleDisplayInt(s.quick_sale_net, pct, role),
    unknown_cost_net: scaleDisplayInt(s.unknown_cost_net, pct, role),
    payments: s.payments.map((p) => ({
      ...p,
      amount: scaleDisplayInt(p.amount, pct, role),
    })),
    sales_cost: scaleNullable(s.sales_cost, pct, role),
    allocation_variance: scaleNullable(s.allocation_variance, pct, role),
    cogs: scaleNullable(s.cogs, pct, role),
    gross_profit: scaleNullable(s.gross_profit, pct, role),
    stock_write_offs: scaleNullable(s.stock_write_offs, pct, role),
    operating_expenses: scaleNullable(s.operating_expenses, pct, role),
    net_profit: scaleNullable(s.net_profit, pct, role),
  };
}

export function scaleStaffRows(
  rows: StaffPerformanceRow[],
  pct: number,
  role: string | null | undefined,
): StaffPerformanceRow[] {
  return rows.map((r) => ({
    ...r,
    discounts: scaleDisplayInt(r.discounts, pct, role),
    net_sales: scaleDisplayInt(r.net_sales, pct, role),
    avg_basket: scaleDisplayInt(r.avg_basket, pct, role),
  }));
}

export function scaleReturnsReport(
  r: ReturnsReport,
  pct: number,
  role: string | null | undefined,
): ReturnsReport {
  return {
    ...r,
    exchange_credit: scaleDisplayInt(r.exchange_credit, pct, role),
    top_products: r.top_products.map((p) => ({
      ...p,
      credit: scaleDisplayInt(p.credit, pct, role),
    })),
  };
}

export function scaleHourlyRows(
  rows: HourlySalesRow[],
  pct: number,
  role: string | null | undefined,
): HourlySalesRow[] {
  return rows.map((r) => ({
    ...r,
    net_sales: scaleDisplayInt(r.net_sales, pct, role),
  }));
}

export function scaleStockHealthReport(
  r: StockHealthReport,
  pct: number,
  role: string | null | undefined,
): StockHealthReport {
  const scaleRow = (row: StockHealthReport["low_stock"][number]) => ({
    ...row,
    stock_value: scaleNullable(row.stock_value, pct, role),
  });
  return {
    ...r,
    dead_stock_value: scaleNullable(r.dead_stock_value, pct, role),
    low_stock: r.low_stock.map(scaleRow),
    dead_stock: r.dead_stock.map(scaleRow),
  };
}

export function scaleCashVarianceReport(
  r: CashVarianceReport,
  pct: number,
  role: string | null | undefined,
): CashVarianceReport {
  return {
    ...r,
    total_variance: scaleDisplayInt(r.total_variance, pct, role),
    total_pay_in: scaleDisplayInt(r.total_pay_in, pct, role),
    total_pay_out: scaleDisplayInt(r.total_pay_out, pct, role),
    sessions: r.sessions.map((s) => ({
      ...s,
      pay_in: scaleDisplayInt(s.pay_in, pct, role),
      pay_out: scaleDisplayInt(s.pay_out, pct, role),
      variance: scaleDisplayInt(s.variance, pct, role),
    })),
  };
}

export function scaleReportPrintPayload(
  payload: ReportPrintPayload,
  pct: number,
  role: string | null | undefined,
): ReportPrintPayload {
  switch (payload.section) {
    case "pnl":
      return { ...payload, current: scaleFinancialSummary(payload.current, pct, role) };
    case "staff":
      return { ...payload, rows: scaleStaffRows(payload.rows, pct, role) };
    case "returns":
      return { ...payload, report: scaleReturnsReport(payload.report, pct, role) };
    case "hourly":
      return { ...payload, rows: scaleHourlyRows(payload.rows, pct, role) };
    case "stock":
      return { ...payload, report: scaleStockHealthReport(payload.report, pct, role) };
    case "cash_variance":
      return { ...payload, report: scaleCashVarianceReport(payload.report, pct, role) };
  }
}
