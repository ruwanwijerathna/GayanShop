import type { Logo } from "@/db/bindings";
import { formatMoney } from "@/lib/money";
import type { ReportPrintPayload } from "../types";
import { ReceiptContainer } from "./ReceiptContainer";

export interface ReportReceiptTemplateProps {
  data: ReportPrintPayload;
  logo?: Logo | null;
  logoDataUrl?: string | null;
  storeName?: string;
}

const TITLES: Record<ReportPrintPayload["section"], string> = {
  pnl: "PROFIT & LOSS REPORT",
  staff: "STAFF SALES REPORT",
  returns: "RETURNS & EXCHANGES",
  hourly: "PEAK HOURS SALES",
  stock: "STOCK HEALTH REPORT",
  cash_variance: "CASH VARIANCE REPORT",
};

function Line({ label, value, bold = false }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${bold ? "font-bold" : ""}`}>
      <span className="truncate">{label}</span>
      <span className="shrink-0 font-mono">{value}</span>
    </div>
  );
}

function fmtHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00 ${suffix}`;
}

export function ReportReceiptTemplate({ data, logo, logoDataUrl, storeName }: ReportReceiptTemplateProps) {
  const printedAt = new Date().toLocaleString("en-LK", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <ReceiptContainer logo={logo} logoDataUrl={logoDataUrl} storeName={storeName}>
      <div className="border border-black py-1 text-center">
        <p className="text-[10px] font-bold">{TITLES[data.section]}</p>
      </div>

      <div className="flex flex-col gap-0.5 border-b border-dashed border-black/80 pb-1.5 text-[9px]">
        <Line label="Period:" value={data.periodLabel} />
        <Line label="Scope:" value={data.scopeLabel} />
        <Line label="Printed:" value={printedAt} />
      </div>

      {data.section === "pnl" && (
        <div className="flex flex-col gap-1 text-[10px]">
          <Line label="Bills" value={String(data.current.sales_count)} />
          <Line label="Total sales" value={formatMoney(data.current.gross_sales)} />
          <Line label="Discounts" value={formatMoney(data.current.discounts)} />
          <Line label="Net sales" value={formatMoney(data.current.net_sales)} bold />
          <Line label="Average bill" value={formatMoney(data.current.avg_basket)} />
          {/* Profit/cost lines are owner-tier (Rust leaves them null otherwise); Expenses is independent, so
              a viewer permitted expenses but not profit still sees it. */}
          {(data.current.cogs !== null || data.current.operating_expenses !== null) && (
            <div className="mt-1 flex flex-col gap-1 border-t border-dashed border-black/80 pt-1">
              {data.current.cogs !== null && (
                <Line label="Item cost" value={formatMoney(data.current.cogs)} />
              )}
              {data.current.gross_profit !== null && (
                <Line label="Gross profit" value={formatMoney(data.current.gross_profit)} bold />
              )}
              {data.current.operating_expenses !== null && (
                <Line label="Expenses" value={formatMoney(data.current.operating_expenses)} />
              )}
              {data.current.net_profit !== null && (
                <Line label="Net profit" value={formatMoney(data.current.net_profit)} bold />
              )}
            </div>
          )}
          {data.current.payments.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-dashed border-black/80 pt-1">
              <p className="font-bold">PAYMENTS</p>
              {data.current.payments.map((p) => (
                <Line
                  key={p.method}
                  label={`${p.method.toUpperCase()} (${p.count})`}
                  value={formatMoney(p.amount)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {data.section === "staff" && (
        <div className="flex flex-col gap-1.5 text-[10px]">
          {data.rows.length === 0 ? (
            <p className="text-center">No sales in this period.</p>
          ) : (
            data.rows.map((r) => (
              <div key={r.staff_id} className="border-b border-dotted border-black/50 pb-1 last:border-b-0">
                <Line label={r.staff_name} value={formatMoney(r.net_sales)} bold />
                <div className="flex justify-between text-[9px]">
                  <span>
                    Bills: {r.sales_count} · Items: {r.items_sold}
                  </span>
                  <span>Disc: {formatMoney(r.discounts)}</span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {data.section === "returns" && (
        <div className="flex flex-col gap-1 text-[10px]">
          <Line label="Exchanges" value={String(data.report.exchange_count)} bold />
          <Line label="Returned units" value={String(data.report.returned_items)} />
          <Line label="Exchange credit" value={formatMoney(data.report.exchange_credit)} bold />
          <Line label="Late (>7d)" value={String(data.report.late_exchanges)} />
          {data.report.top_products.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-dashed border-black/80 pt-1">
              <p className="font-bold">RETURNED ITEMS</p>
              {data.report.top_products.slice(0, 15).map((p) => (
                <Line
                  key={p.product_id ?? p.product_name}
                  label={`${p.product_name} (x${p.qty})`}
                  value={formatMoney(p.credit)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {data.section === "hourly" && (
        <div className="flex flex-col gap-1 text-[10px]">
          {data.rows.length === 0 ? (
            <p className="text-center">No sales in this period.</p>
          ) : (
            data.rows.map((r) => (
              <Line
                key={r.hour}
                label={`${fmtHour(r.hour)} (${r.sales_count})`}
                value={formatMoney(r.net_sales)}
              />
            ))
          )}
        </div>
      )}

      {data.section === "stock" && (
        <div className="flex flex-col gap-1 text-[10px]">
          <Line label="Out of stock" value={String(data.report.out_of_stock_count)} bold />
          <Line label="Low stock (<=5)" value={String(data.report.low_stock_count)} />
          <Line label="Dead stock (30d+)" value={String(data.report.dead_stock_count)} />
          {data.report.dead_stock_value !== null && (
            <Line label="Dead stock value" value={formatMoney(data.report.dead_stock_value)} bold />
          )}
          {data.report.low_stock.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-dashed border-black/80 pt-1">
              <p className="font-bold">LOW / OUT OF STOCK (TOP 15)</p>
              {data.report.low_stock.slice(0, 15).map((r) => (
                <Line key={r.product_id} label={r.name} value={`${r.on_hand} qty`} />
              ))}
            </div>
          )}
        </div>
      )}

      {data.section === "cash_variance" && (
        <div className="flex flex-col gap-1 text-[10px]">
          <Line label="Closed shifts" value={String(data.report.session_count)} />
          <Line
            label="Short / Over shifts"
            value={`${data.report.short_count} / ${data.report.over_count}`}
          />
          <Line label="Total variance" value={formatMoney(data.report.total_variance)} bold />
          <Line label="Total pay in" value={formatMoney(data.report.total_pay_in)} />
          <Line label="Total pay out" value={formatMoney(data.report.total_pay_out)} />
          <Line label="No-sale opens" value={String(data.report.no_sale_count)} />
          {data.report.sessions.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-dashed border-black/80 pt-1">
              <p className="font-bold">RECENT SHIFTS</p>
              {data.report.sessions.slice(0, 10).map((s) => (
                <Line
                  key={s.session_id}
                  label={`${s.business_date} ${s.device_code}`}
                  value={formatMoney(s.variance)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </ReceiptContainer>
  );
}
