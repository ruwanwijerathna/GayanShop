// Report period picker (doc §5.2): day, week, month, year, all time or a custom inclusive range. Rust
// resolves the period against the store calendar (week start, business dates), so this only builds it.
import { useTranslation } from "react-i18next";
import { DatePickerField, MonthPickerField } from "@/components/common/DatePicker";
import { SelectField } from "@/components/common/SelectField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Period } from "@/db/bindings";
import { cn } from "@/lib/utils";

export type PeriodKind = Period["kind"];
export const PERIOD_KINDS: PeriodKind[] = ["day", "week", "month", "year", "all_time", "custom"];

const FIELD = "h-12 text-base";

function yearMonth(date: string): { year: number; month: number } {
  return { year: Number.parseInt(date.slice(0, 4), 10), month: Number.parseInt(date.slice(5, 7), 10) };
}

/** The default period of a kind, anchored on today's business date (`YYYY-MM-DD`). */
export function periodFor(kind: PeriodKind, today: string): Period {
  switch (kind) {
    case "day":
      return { kind, date: today };
    case "week":
      return { kind, any_date: today };
    case "month":
      return { kind, ...yearMonth(today) };
    case "year":
      return { kind, year: yearMonth(today).year };
    case "all_time":
      return { kind };
    case "custom":
      return { kind, from: `${today.slice(0, 8)}01`, to: today };
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function PeriodPicker({
  value,
  onChange,
  today,
  variant = "buttons",
}: {
  value: Period;
  onChange: (p: Period) => void;
  today: string;
  variant?: "buttons" | "select";
}) {
  const { t } = useTranslation();
  const setDate = (text: string, make: (d: string) => Period) => {
    if (DATE.test(text)) onChange(make(text));
  };
  const compact = variant === "select";
  const inputClass = compact ? "h-12 rounded-xl text-base" : FIELD;
  return (
    <div className={cn("flex gap-3", compact ? "flex-wrap items-center gap-2.5" : "flex-col")}>
      {compact ? (
        <SelectField
          aria-label={t("period.label")}
          value={value.kind}
          onValueChange={(k) => onChange(periodFor(k as PeriodKind, today))}
          options={PERIOD_KINDS.map((k) => ({ value: k, label: t(`period.${k}`) }))}
          className="w-auto min-w-36 rounded-xl"
        />
      ) : (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("period.label")}>
          {PERIOD_KINDS.map((k) => (
            <Button
              key={k}
              type="button"
              size="pos"
              variant={value.kind === k ? "default" : "outline"}
              aria-pressed={value.kind === k}
              onClick={() => onChange(periodFor(k, today))}
            >
              {t(`period.${k}`)}
            </Button>
          ))}
        </div>
      )}
      <div className={cn("flex flex-wrap", compact ? "items-center gap-2" : "items-end gap-3")}>
        {value.kind === "day" && (
          <div className="flex flex-col gap-2">
            {!compact && <Label htmlFor="period-day">{t("period.date")}</Label>}
            <DatePickerField
              id="period-day"
              aria-label={t("period.date")}
              className={cn(inputClass, "w-44")}
              value={value.date}
              onChange={(d) => setDate(d, (date) => ({ kind: "day", date }))}
            />
          </div>
        )}
        {value.kind === "week" && (
          <div className="flex flex-col gap-2">
            {!compact && <Label htmlFor="period-week">{t("period.weekOf")}</Label>}
            <DatePickerField
              id="period-week"
              aria-label={t("period.weekOf")}
              className={cn(inputClass, "w-44")}
              value={value.any_date}
              onChange={(d) => setDate(d, (any_date) => ({ kind: "week", any_date }))}
            />
          </div>
        )}
        {value.kind === "month" && (
          <div className="flex flex-col gap-2">
            {!compact && <Label htmlFor="period-month">{t("period.month")}</Label>}
            <MonthPickerField
              id="period-month"
              aria-label={t("period.month")}
              className={cn(inputClass, "w-40")}
              value={`${value.year}-${String(value.month).padStart(2, "0")}`}
              onChange={(m) => {
                if (/^\d{4}-\d{2}$/.test(m)) onChange({ kind: "month", ...yearMonth(`${m}-01`) });
              }}
            />
          </div>
        )}
        {value.kind === "year" && (
          <div className="flex flex-col gap-2">
            {!compact && <Label htmlFor="period-year">{t("period.year")}</Label>}
            <Input
              id="period-year"
              inputMode="numeric"
              aria-label={t("period.year")}
              className={inputClass}
              value={String(value.year)}
              onChange={(e) => {
                if (/^\d{4}$/.test(e.target.value))
                  onChange({ kind: "year", year: Number.parseInt(e.target.value, 10) });
              }}
            />
          </div>
        )}
        {value.kind === "custom" && (
          <>
            <div className="flex flex-col gap-2">
              {!compact && <Label htmlFor="period-from">{t("period.from")}</Label>}
              <DatePickerField
                id="period-from"
                aria-label={t("period.from")}
                className={cn(inputClass, "w-44")}
                value={value.from}
                onChange={(d) => setDate(d, (from) => ({ ...value, from }))}
              />
            </div>
            {compact && <span className="text-muted-foreground">–</span>}
            <div className="flex flex-col gap-2">
              {!compact && <Label htmlFor="period-to">{t("period.to")}</Label>}
              <DatePickerField
                id="period-to"
                aria-label={t("period.to")}
                className={cn(inputClass, "w-44")}
                value={value.to}
                onChange={(d) => setDate(d, (to) => ({ ...value, to }))}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
