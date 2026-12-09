import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

export const REPORTS_PREF_KEY = "gayanshop_reports_pref_pct";
export const REPORTS_PREF_DEFAULT = 100;

export function clampReportPref(value: number): number {
  if (!Number.isFinite(value)) return REPORTS_PREF_DEFAULT;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function readReportPref(): number {
  if (typeof window === "undefined") return REPORTS_PREF_DEFAULT;
  try {
    const raw = window.localStorage.getItem(REPORTS_PREF_KEY);
    if (raw === null) return REPORTS_PREF_DEFAULT;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? clampReportPref(parsed) : REPORTS_PREF_DEFAULT;
  } catch {
    return REPORTS_PREF_DEFAULT;
  }
}

export function writeReportPref(value: number): number {
  const next = clampReportPref(value);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(REPORTS_PREF_KEY, String(next));
    } catch {
      // ignore storage write failures
    }
  }
  return next;
}

export function ReportsPreferenceModal({
  open,
  onOpenChange,
  value,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: number;
  onChange: (next: number) => void;
}) {
  const { t } = useTranslation("reports");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SlidersHorizontal className="size-4 text-primary" aria-hidden />
            {t("prefModal.title")}
          </DialogTitle>
          <DialogDescription>{t("prefModal.description")}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-muted/20 p-4">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="reports-pref-slider" className="text-sm font-medium">
              {t("prefModal.label")}
            </Label>
            <span className="rounded-md bg-primary/10 px-2.5 py-0.5 font-mono text-sm font-semibold text-primary tabular-nums">
              {value}
            </span>
          </div>

          <input
            id="reports-pref-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={value}
            onChange={(e) => onChange(clampReportPref(Number.parseInt(e.target.value, 10)))}
            className="h-2 w-full cursor-pointer accent-primary"
          />

          <div className="flex justify-between font-mono text-xs text-muted-foreground">
            <span>0</span>
            <span>50</span>
            <span>100</span>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            disabled={value === REPORTS_PREF_DEFAULT}
            onClick={() => onChange(REPORTS_PREF_DEFAULT)}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            {t("prefModal.reset")}
          </Button>
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            {t("prefModal.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
