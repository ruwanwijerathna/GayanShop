import { Printer } from "lucide-react";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useReceiptHeader } from "@/db/hooks";
import { playCue } from "@/lib/audio";
import { ReportReceiptTemplate } from "./templates";
import { usePrintReceiptStore } from "./PrintableReceiptPortal";
import type { ReportPrintPayload } from "./types";

export function ReportPreviewDialog({
  report,
  onClose,
}: {
  report: ReportPrintPayload | null;
  onClose: () => void;
}) {
  const { t } = useTranslation(["reports", "common"]);
  const header = useReceiptHeader();

  const triggerPrint = useCallback(() => {
    if (!report) return;
    usePrintReceiptStore
      .getState()
      .printTemplate({ type: "report_summary", data: report }, { reprint: false });
    playCue("tick");
    toast.success(t("reports:printSent"));
    onClose();
  }, [report, t, onClose]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && report) {
        e.preventDefault();
        triggerPrint();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [report, triggerPrint]);

  return (
    <Dialog open={Boolean(report)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100vh-3.5rem)] w-full max-w-md flex-col gap-3 overflow-hidden rounded-xl p-4 shadow-2xl sm:p-5">
        <DialogHeader className="shrink-0 border-b pb-2 pr-8">
          <DialogTitle className="text-lg">{t("reports:receiptPreview")}</DialogTitle>
        </DialogHeader>
        {report && (
          <div className="flex min-h-0 flex-1 items-start justify-center overflow-y-auto rounded-md border bg-neutral-100/70 px-2 py-2">
            <div className="h-fit w-full max-w-[288px] rounded border border-border bg-white shadow-sm">
              <ReportReceiptTemplate
                data={report}
                logo={header.data?.logo}
                storeName={header.data?.store_name}
              />
            </div>
          </div>
        )}
        <DialogFooter className="flex shrink-0 flex-row items-center justify-between gap-3 border-t pt-2 sm:justify-between">
          {report && (
            <Button
              type="button"
              size="pos"
              className="flex-1 text-base font-semibold"
              onClick={triggerPrint}
            >
              <Printer className="mr-2 size-5" />
              {t("common:receipt.print", { defaultValue: "Print" })}
            </Button>
          )}
          <Button type="button" size="pos" variant="outline" onClick={onClose}>
            {t("common:actions.close", { defaultValue: "Close" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
