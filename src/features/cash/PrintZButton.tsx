import { Printer } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Can } from "@/components/auth/Can";
import { ZReportDialog } from "@/components/receipt/ZReportDialog";
import { Button } from "@/components/ui/button";
import type { ZReport_Serialize as ZReport } from "@/db/bindings";
import { CommandError } from "@/db/client";
import { usePrinterProfile, useReprintZReport } from "@/db/hooks";
import { translateError } from "@/i18n";
import { playCue } from "@/lib/audio";

/** "Print again": previews (when enabled) or queues the Z-report of a closed shift on this counter's receipt printer. */
export function PrintZButton({ sessionId, report }: { sessionId: string; report?: ZReport }) {
  const { t, i18n } = useTranslation("cash");
  const reprint = useReprintZReport();
  const profile = usePrinterProfile();
  const [previewOpen, setPreviewOpen] = useState(false);

  const previewBeforePrint =
    Boolean(profile.data?.preview_before_print) ||
    localStorage.getItem("pos_preview_receipt") === "true";

  return (
    <Can perm="REPRINT_RECEIPT">
      <>
        <Button
          type="button"
          size="pos"
          variant="outline"
          disabled={reprint.isPending}
          onClick={() => {
            if (previewBeforePrint && report) {
              setPreviewOpen(true);
              return;
            }
            reprint.mutate(sessionId, {
              onSuccess: () => {
                playCue("tick");
                toast.success(t("z.printed"));
              },
              onError: (e) => {
                playCue("error");
                if (e instanceof CommandError) toast.error(translateError(i18n.t, e.error));
              },
            });
          }}
        >
          <Printer aria-hidden />
          {t("z.print")}
        </Button>
        {previewOpen && report && (
          <ZReportDialog report={report} isReprint onClose={() => setPreviewOpen(false)} />
        )}
      </>
    </Can>
  );
}
