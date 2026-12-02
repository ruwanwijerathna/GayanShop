import { CircleAlert, CircleCheck, Database, FolderOpen, HardDrive, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAppInfo, useIntegrity } from "@/db/hooks";

/** Counter health header and diagnostics card (doc §13.2). */
export function CounterStatus() {
  const { t } = useTranslation("app");
  const info = useAppInfo();
  const integrity = useIntegrity();
  const report = integrity.data;
  const healthy =
    report &&
    report.quick_check === "ok" &&
    report.pending_orders === 0 &&
    report.unreversed_voids === 0 &&
    report.over_returned === 0 &&
    !report.stale_sync_flag;

  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("status.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("status.subtitle")}</p>
        </div>
        {report &&
          (healthy ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-success-surface px-3.5 py-1.5 text-sm font-medium text-success-foreground">
              <CircleCheck aria-hidden className="size-4" />
              {t("status.healthy")}
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 rounded-full border border-warning/40 bg-warning px-3.5 py-1.5 text-sm font-medium text-warning-foreground">
              <CircleAlert aria-hidden className="size-4" />
              {t("status.problems")}
            </span>
          ))}
      </header>

      <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="flex flex-col gap-1 rounded-lg border border-border/60 bg-background/50 p-3.5">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <HardDrive className="size-3.5" aria-hidden />
              {t("status.version")}
            </dt>
            <dd className="font-mono text-lg font-semibold tabular-nums">{info.data?.app_version ?? "…"}</dd>
          </div>

          <div className="flex flex-col gap-1 rounded-lg border border-border/60 bg-background/50 p-3.5">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Database className="size-3.5" aria-hidden />
              {t("status.schema")}
            </dt>
            <dd className="font-mono text-lg font-semibold tabular-nums">
              {info.data?.schema_version ?? "…"}
            </dd>
          </div>

          <div className="flex flex-col gap-1 rounded-lg border border-border/60 bg-background/50 p-3.5">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <ShieldCheck className="size-3.5" aria-hidden />
              {t("status.quickCheck")}
            </dt>
            <dd className="font-mono text-lg font-semibold uppercase">{report?.quick_check ?? "…"}</dd>
          </div>

          <div className="flex flex-col gap-1 rounded-lg border border-border/60 bg-background/50 p-3.5">
            <dt className="text-xs font-medium text-muted-foreground">{t("status.pendingOrders")}</dt>
            <dd className="font-mono text-lg font-semibold tabular-nums">
              {report
                ? `${report.pending_orders} / ${report.unreversed_voids} / ${report.over_returned}`
                : "…"}
            </dd>
          </div>
        </dl>

        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-border/50 bg-background/40 px-3.5 py-2.5 text-xs">
          <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="font-medium text-muted-foreground">{t("status.dataDir")}:</span>
          <span className="font-mono text-foreground break-all">{info.data?.data_dir ?? "…"}</span>
        </div>
      </div>
    </section>
  );
}
