import { ArrowDownLeft, ArrowUpRight, DoorOpen } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ZReport } from "@/db/bindings";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-4 py-1", strong && "font-semibold")}>
      <dt>{label}</dt>
      <dd className="font-mono">{value}</dd>
    </div>
  );
}

/** Pay-ins, pay-outs and no-sale openings of a shift, oldest first. */
export function MovementList({ items }: { items: ZReport["drawer"] }) {
  const { t, i18n } = useTranslation("cash");
  const clock = (iso: string) =>
    new Date(iso).toLocaleTimeString(i18n.resolvedLanguage === "si" ? "si-LK" : "en-LK", {
      hour: "2-digit",
      minute: "2-digit",
    });
  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border/70 bg-background/60">
      {items.map((m) => {
        const isPayIn = m.kind === "pay_in";
        const isPayOut = m.kind === "pay_out";
        return (
          <li
            key={`${m.kind}-${m.created_at}`}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted/40"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
                  isPayIn && "bg-success-surface text-success-foreground",
                  isPayOut && "bg-destructive/15 text-destructive",
                  !isPayIn && !isPayOut && "bg-muted text-muted-foreground",
                )}
              >
                {isPayIn && <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden />}
                {isPayOut && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />}
                {!isPayIn && !isPayOut && <DoorOpen className="h-3.5 w-3.5" aria-hidden />}
                {t(`movements.kind.${m.kind}`, { defaultValue: m.kind })}
              </span>
              {m.reason !== "" && <span className="font-medium text-foreground">{m.reason}</span>}
              <span className="text-xs text-muted-foreground">
                {clock(m.created_at)} · {m.staff}
                {m.approved_by && ` (${t("z.approvedBy", { name: m.approved_by })})`}
              </span>
            </div>
            {m.kind !== "no_sale" && (
              <span
                className={cn(
                  "font-mono text-sm font-semibold tabular-nums",
                  isPayIn && "text-success-foreground",
                  isPayOut && "text-destructive",
                )}
              >
                {formatMoney(m.amount)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The Z-report (or X-report while the session is open), as printed: one session on one counter. */
export function ZReportView({ report, actions }: { report: ZReport; actions?: ReactNode }) {
  const { t } = useTranslation("cash");
  const variance = report.variance;
  return (
    <section aria-labelledby="z-title" className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <header className="flex flex-wrap items-center gap-3">
        <h2 id="z-title" className="flex-1 text-xl font-semibold">
          {report.session.status === "open" ? t("z.still") : t("z.title")}
          <span className="ml-3 text-sm font-normal text-muted-foreground">
            {report.session.business_date}
          </span>
        </h2>
        {actions}
      </header>
      <dl className="divide-y divide-border">
        <Row label={t("z.sales")} value={String(report.sales_count)} />
        <Row label={t("z.items")} value={String(report.items_sold)} />
        <Row label={t("z.gross")} value={formatMoney(report.gross_sales)} />
        <Row label={t("z.discounts")} value={formatMoney(report.discount_total)} />
        <Row label={t("z.total")} value={formatMoney(report.sales_total)} strong />
      </dl>
      <h3 className="font-semibold">{t("z.payments")}</h3>
      <dl className="divide-y divide-border">
        {report.payments.map((p) => (
          <Row
            key={p.method}
            label={t(`z.method.${p.method}`, { defaultValue: p.method })}
            value={`${p.count} · ${formatMoney(p.amount)}`}
          />
        ))}
        <Row label={t("z.change")} value={formatMoney(report.change_given)} />
        <Row
          label={t("z.overrides")}
          value={`${report.overrides_count} · ${formatMoney(report.overrides_value)}`}
        />
        <Row
          label={t("z.quickSales")}
          value={`${report.quick_sale_lines} · ${formatMoney(report.quick_sale_net)}`}
        />
        {report.exchanges_count > 0 && (
          <>
            <Row
              label={t("z.exchanges")}
              value={`${report.exchanges_count} · ${formatMoney(report.exchange_credit)}`}
            />
            <Row label={t("z.returnedItems")} value={String(report.returned_items)} />
          </>
        )}
        <Row label={t("z.voids")} value={`${report.voids_count} · ${formatMoney(report.voids_value)}`} />
      </dl>
      {report.voids.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {report.voids.map((v) => (
            <li key={`${v.receipt_no}-${v.voided_at}`}>
              <span className="font-mono">{v.receipt_no}</span> · {t(`z.reason.${v.reason}`)} ·{" "}
              {formatMoney(v.value)} · {v.voided_by}
              {v.approved_by && ` (${t("z.approvedBy", { name: v.approved_by })})`}
            </li>
          ))}
        </ul>
      )}
      {report.drawer.length > 0 && (
        <>
          <h3 className="font-semibold">{t("z.movements")}</h3>
          <MovementList items={report.drawer} />
        </>
      )}
      <dl className="divide-y divide-border">
        <Row label={t("z.float")} value={formatMoney(report.opening_float)} />
        <Row label={t("z.cashSales")} value={formatMoney(report.cash_sales)} />
        <Row label={t("z.payIns")} value={formatMoney(report.pay_ins)} />
        <Row label={t("z.payOuts")} value={formatMoney(report.pay_outs)} />
        <Row label={t("z.noSales")} value={String(report.no_sales)} />
        <Row label={t("z.expected")} value={formatMoney(report.expected_cash)} strong />
        {report.counted_cash !== null && report.counted_cash !== undefined && (
          <Row label={t("z.counted")} value={formatMoney(report.counted_cash)} strong />
        )}
        {variance !== null && variance !== undefined && (
          <div
            className={cn(
              "flex justify-between gap-4 py-1 font-semibold",
              variance < 0 ? "text-destructive" : variance === 0 && "text-success-foreground",
            )}
          >
            <dt>{t("z.variance")}</dt>
            <dd className="font-mono">{formatMoney(variance)}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
