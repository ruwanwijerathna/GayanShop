import { useTranslation } from "react-i18next";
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
  const { t, i18n } = useTranslation("printing");
  const locale = i18n.resolvedLanguage === "si" ? "si-LK" : "en-LK";
  const printedAt = new Date().toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <ReceiptContainer logo={logo} logoDataUrl={logoDataUrl} storeName={storeName}>
      <div className="border border-black py-1 text-center">
        <p className="text-[10px] font-bold">{t(`reportReceipt.titles.${data.section}`)}</p>
      </div>

      <div className="flex flex-col gap-0.5 border-b border-dashed border-black/80 pb-1.5 text-[9px]">
        <Line label={t("reportReceipt.period")} value={data.periodLabel} />
        <Line label={t("reportReceipt.scope")} value={data.scopeLabel} />
        <Line label={t("reportReceipt.printed")} value={printedAt} />
      </div>

      {data.section === "pnl" && (
        <div className="flex flex-col gap-1 text-[10px]">
          <Line label={t("reportReceipt.bills")} value={String(data.current.sales_count)} />
          <Line label={t("reportReceipt.totalSales")} value={formatMoney(data.current.gross_sales)} />
          <Line label={t("reportReceipt.discounts")} value={formatMoney(data.current.discounts)} />
          <Line label={t("reportReceipt.netSales")} value={formatMoney(data.current.net_sales)} bold />
          <Line label={t("reportReceipt.averageBill")} value={formatMoney(data.current.avg_basket)} />
          {/* Profit/cost lines are owner-tier (Rust leaves them null otherwise); Expenses is independent, so
              a viewer permitted expenses but not profit still sees it. */}
          {(data.current.cogs !== null || data.current.operating_expenses !== null) && (
            <div className="mt-1 flex flex-col gap-1 border-t border-dashed border-black/80 pt-1">
              {data.current.cogs !== null && (
                <Line label={t("reportReceipt.itemCost")} value={formatMoney(data.current.cogs)} />
              )}
              {data.current.gross_profit !== null && (
                <Line
                  label={t("reportReceipt.grossProfit")}
                  value={formatMoney(data.current.gross_profit)}
                  bold
                />
              )}
              {data.current.operating_expenses !== null && (
                <Line
                  label={t("reportReceipt.expenses")}
                  value={formatMoney(data.current.operating_expenses)}
                />
              )}
              {data.current.net_profit !== null && (
                <Line
                  label={t("reportReceipt.netProfit")}
                  value={formatMoney(data.current.net_profit)}
                  bold
                />
              )}
            </div>
          )}
          {data.current.payments.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-dashed border-black/80 pt-1">
              <p className="font-bold">{t("reportReceipt.payments")}</p>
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
            <p className="text-center">{t("reportReceipt.noSales")}</p>
          ) : (
            data.rows.map((r) => (
              <div key={r.staff_id} className="border-b border-dotted border-black/50 pb-1 last:border-b-0">
                <Line label={r.staff_name} value={formatMoney(r.net_sales)} bold />
                <div className="flex justify-between text-[9px]">
                  <span>{t("reportReceipt.staffStats", { bills: r.sales_count, items: r.items_sold })}</span>
                  <span>{t("reportReceipt.staffDiscount", { amount: formatMoney(r.discounts) })}</span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {data.section === "returns" && (
        <div className="flex flex-col gap-1 text-[10px]">
          <Line label={t("reportReceipt.exchanges")} value={String(data.report.exchange_count)} bold />
          <Line label={t("reportReceipt.returnedUnits")} value={String(data.report.returned_items)} />
          <Line
            label={t("reportReceipt.exchangeCredit")}
            value={formatMoney(data.report.exchange_credit)}
            bold
          />
          <Line label={t("reportReceipt.lateExchanges")} value={String(data.report.late_exchanges)} />
          {data.report.top_products.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-dashed border-black/80 pt-1">
              <p className="font-bold">{t("reportReceipt.returnedItems")}</p>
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
            <p className="text-center">{t("reportReceipt.noSales")}</p>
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
          <Line label={t("reportReceipt.outOfStock")} value={String(data.report.out_of_stock_count)} bold />
          <Line label={t("reportReceipt.lowStock")} value={String(data.report.low_stock_count)} />
          <Line label={t("reportReceipt.deadStock")} value={String(data.report.dead_stock_count)} />
          {data.report.dead_stock_value !== null && (
            <Line
              label={t("reportReceipt.deadStockValue")}
              value={formatMoney(data.report.dead_stock_value)}
              bold
            />
          )}
          {data.report.low_stock.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-dashed border-black/80 pt-1">
              <p className="font-bold">{t("reportReceipt.lowOutTop15")}</p>
              {data.report.low_stock.slice(0, 15).map((r) => (
                <Line
                  key={r.product_id}
                  label={r.name}
                  value={t("reportReceipt.qtySuffix", { count: r.on_hand })}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {data.section === "cash_variance" && (
        <div className="flex flex-col gap-1 text-[10px]">
          <Line label={t("reportReceipt.closedShifts")} value={String(data.report.session_count)} />
          <Line
            label={t("reportReceipt.shortOverShifts")}
            value={`${data.report.short_count} / ${data.report.over_count}`}
          />
          <Line
            label={t("reportReceipt.totalVariance")}
            value={formatMoney(data.report.total_variance)}
            bold
          />
          <Line label={t("reportReceipt.totalPayIn")} value={formatMoney(data.report.total_pay_in)} />
          <Line label={t("reportReceipt.totalPayOut")} value={formatMoney(data.report.total_pay_out)} />
          <Line label={t("reportReceipt.noSaleOpens")} value={String(data.report.no_sale_count)} />
          {data.report.sessions.length > 0 && (
            <div className="mt-1 flex flex-col gap-0.5 border-t border-dashed border-black/80 pt-1">
              <p className="font-bold">{t("reportReceipt.recentShifts")}</p>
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
