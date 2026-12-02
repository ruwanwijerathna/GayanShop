import { Printer, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { PrinterStatusView } from "@/db/bindings";
import { usePrintDismissFailed, usePrinterStatus, usePrintRecoveryResolve, usePrintRetry } from "@/db/hooks";

const KNOWN_FAULTS = new Set([
  "PAPER_OUT",
  "COVER_OPEN",
  "PRINTER_ERROR",
  "TIMEOUT",
  "CONNECT_FAILED",
  "WRITE_FAILED",
  "PRINTER_NOT_FOUND",
  "STATUS_FAILED",
  "UNSUPPORTED",
  "RENDER_FAILED",
]);

// Amber, not red (doc §1.9 "printer or system problem"): the sale is saved, this is a hardware nag.
const BAR =
  "mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-foreground shadow-xs";

function BannerIcon({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-500">
      {children}
    </div>
  );
}

/**
 * The persistent printer banner (doc §7.5): unprinted receipts from before a restart ("Print now / Skip",
 * never a silent reprint) and stuck receipts ("Retry / Reprint later"). It never blocks selling: it is a
 * bar, not a modal, and the sale is already saved.
 */
export function PrinterBanner() {
  const { t } = useTranslation("printing");
  const status = usePrinterStatus();
  const resolve = usePrintRecoveryResolve();
  const retry = usePrintRetry();
  const dismiss = usePrintDismissFailed();
  const s: PrinterStatusView | undefined = status.data;
  if (!s) return null;

  const fault = s.fault && KNOWN_FAULTS.has(s.fault) ? t(`faults.${s.fault}`) : t("faults.unknown");
  const waiting = s.failed + (s.health === "ready" ? 0 : s.queued);

  return (
    <div aria-live="polite">
      {s.recovered > 0 && (
        <div role="status" className={BAR}>
          <div className="flex min-w-0 items-center gap-3">
            <BannerIcon>
              <Printer aria-hidden className="size-4" />
            </BannerIcon>
            <p className="text-sm font-medium">{t("banner.recovered", { count: s.recovered })}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              className="h-8 rounded-lg px-3 text-xs font-medium"
              onClick={() => resolve.mutate(true)}
              disabled={resolve.isPending}
            >
              {t("banner.printNow")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 rounded-lg px-3 text-xs font-medium"
              onClick={() => resolve.mutate(false)}
              disabled={resolve.isPending}
            >
              {t("banner.skip")}
            </Button>
          </div>
        </div>
      )}
      {s.health === "not_configured" && s.queued > 0 && (
        <div role="status" className={BAR}>
          <div className="flex min-w-0 items-center gap-3">
            <BannerIcon>
              <Printer aria-hidden className="size-4" />
            </BannerIcon>
            <p className="text-sm font-medium">{t("banner.notConfigured", { count: s.queued })}</p>
          </div>
        </div>
      )}
      {s.health === "unhealthy" && s.failed === 0 && (
        <div role="status" className={BAR}>
          <div className="flex min-w-0 items-center gap-3">
            <BannerIcon>
              <TriangleAlert aria-hidden className="size-4" />
            </BannerIcon>
            <p className="text-sm font-medium">{t("banner.notResponding")}</p>
          </div>
        </div>
      )}
      {s.health !== "not_configured" && s.failed > 0 && (
        <div role="status" className={BAR}>
          <div className="flex min-w-0 items-center gap-3">
            <BannerIcon>
              <TriangleAlert aria-hidden className="size-4" />
            </BannerIcon>
            <p className="text-sm font-medium">{t("banner.waiting", { fault, count: waiting })}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              className="h-8 rounded-lg px-3 text-xs font-medium"
              onClick={() => retry.mutate()}
              disabled={retry.isPending}
            >
              {t("banner.retry")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 rounded-lg px-3 text-xs font-medium"
              onClick={() => dismiss.mutate()}
              disabled={dismiss.isPending}
            >
              {t("banner.later")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
