import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-\d{2}$/;
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function localTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

function isValidIsoDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const y = Number.parseInt(s.slice(0, 4), 10);
  const m = Number.parseInt(s.slice(5, 7), 10);
  const d = Number.parseInt(s.slice(8, 10), 10);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseViewMonth(value: string): { year: number; month: number } {
  if (ISO_DATE.test(value) || ISO_MONTH.test(value)) {
    const y = Number.parseInt(value.slice(0, 4), 10);
    const m = Number.parseInt(value.slice(5, 7), 10);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) return { year: y, month: m };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

export interface DatePickerFieldProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  placeholder?: string;
  disabled?: boolean;
  allowClear?: boolean;
  className?: string;
  "aria-label"?: string;
}

/**
 * Pure-React date input + Radix Popover calendar. Replaces native `<input type="date">`, whose
 * Win32 WebView2 popup can freeze the desktop window and ignores dark theme tokens.
 */
export function DatePickerField({
  id,
  value,
  onChange,
  min,
  max,
  placeholder = "YYYY-MM-DD",
  disabled,
  allowClear = false,
  className,
  "aria-label": ariaLabel,
}: DatePickerFieldProps) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [view, setView] = useState(() => parseViewMonth(value));
  // A new value from the parent resets the draft and the shown month (adjusted during render, not in an effect).
  const [synced, setSynced] = useState(value);
  if (value !== synced) {
    setSynced(value);
    setDraft(value);
    if (isValidIsoDate(value)) {
      setView(parseViewMonth(value));
    }
  }

  const today = localTodayIso();

  const days = useMemo(() => {
    const firstWeekday = new Date(Date.UTC(view.year, view.month - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(view.year, view.month, 0)).getUTCDate();
    const prevMonthDays = new Date(Date.UTC(view.year, view.month - 1, 0)).getUTCDate();
    const cells: { iso: string; day: number; inMonth: boolean }[] = [];

    for (let i = firstWeekday - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      const pm = view.month === 1 ? 12 : view.month - 1;
      const py = view.month === 1 ? view.year - 1 : view.year;
      cells.push({ iso: `${py}-${pad2(pm)}-${pad2(d)}`, day: d, inMonth: false });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ iso: `${view.year}-${pad2(view.month)}-${pad2(d)}`, day: d, inMonth: true });
    }
    while (cells.length < 42) {
      const d = cells.length - (firstWeekday + daysInMonth) + 1;
      const nm = view.month === 12 ? 1 : view.month + 1;
      const ny = view.month === 12 ? view.year + 1 : view.year;
      cells.push({ iso: `${ny}-${pad2(nm)}-${pad2(d)}`, day: d, inMonth: false });
    }
    return cells;
  }, [view]);

  const shiftMonth = (delta: number) => {
    setView((v) => {
      const m = v.month + delta;
      if (m < 1) return { year: v.year - 1, month: 12 };
      if (m > 12) return { year: v.year + 1, month: 1 };
      return { year: v.year, month: m };
    });
  };

  const monthLabel = new Date(Date.UTC(view.year, view.month - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <div className={cn("relative flex items-center", className)}>
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        placeholder={placeholder}
        disabled={disabled}
        value={draft}
        className="h-full w-full rounded-[inherit] bg-transparent pr-10 font-mono text-inherit"
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          if (next === "" && allowClear) {
            onChange("");
          } else if (isValidIsoDate(next)) {
            onChange(next);
          }
        }}
        onBlur={() => {
          if (draft === "" && allowClear) return;
          if (!isValidIsoDate(draft)) setDraft(value);
        }}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label={ariaLabel ? `${ariaLabel} calendar` : "Open calendar"}
            className="absolute right-1.5 size-8 rounded-lg text-muted-foreground hover:text-foreground"
          >
            <CalendarIcon className="size-4" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-3">
          <div className="mb-2 flex items-center justify-between gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t("datePicker.prevMonth")}
              onClick={() => shiftMonth(-1)}
            >
              <ChevronLeft className="size-4" aria-hidden />
            </Button>
            <span className="text-sm font-semibold">{monthLabel}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t("datePicker.nextMonth")}
              onClick={() => shiftMonth(1)}
            >
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted-foreground">
            {WEEKDAYS.map((w) => (
              <span key={w} className="py-1">
                {w}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {days.map((c) => {
              const selected = c.iso === value;
              const isToday = c.iso === today;
              const outOfRange = Boolean((min && c.iso < min) || (max && c.iso > max));
              return (
                <button
                  key={c.iso}
                  type="button"
                  disabled={outOfRange}
                  onClick={() => {
                    onChange(c.iso);
                    setDraft(c.iso);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex h-8 w-full items-center justify-center rounded-md text-xs font-mono transition-colors",
                    !c.inMonth && "text-muted-foreground/45",
                    c.inMonth && "text-foreground hover:bg-accent",
                    isToday && !selected && "border border-primary/50 font-semibold text-primary",
                    selected && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
                    outOfRange && "pointer-events-none opacity-30",
                  )}
                >
                  {c.day}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-border/60 pt-2">
            {allowClear ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  onChange("");
                  setDraft("");
                  setOpen(false);
                }}
              >
                Clear
              </Button>
            ) : (
              <span />
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs text-primary"
              disabled={Boolean((min && today < min) || (max && today > max))}
              onClick={() => {
                onChange(today);
                setDraft(today);
                setOpen(false);
              }}
            >
              Today
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export interface MonthPickerFieldProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}

/** Pure-React `YYYY-MM` month input + Radix Popover month grid (avoids native `<input type="month">`). */
export function MonthPickerField({
  id,
  value,
  onChange,
  disabled,
  className,
  "aria-label": ariaLabel,
}: MonthPickerFieldProps) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [year, setYear] = useState(() => parseViewMonth(value).year);
  // A new value from the parent resets the draft and the shown year (adjusted during render, not in an effect).
  const [synced, setSynced] = useState(value);
  if (value !== synced) {
    setSynced(value);
    setDraft(value);
    if (ISO_MONTH.test(value)) {
      setYear(parseViewMonth(value).year);
    }
  }

  return (
    <div className={cn("relative flex items-center", className)}>
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        placeholder="YYYY-MM"
        disabled={disabled}
        value={draft}
        className="h-full w-full rounded-[inherit] bg-transparent pr-10 font-mono text-inherit"
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          if (ISO_MONTH.test(next)) {
            const m = Number.parseInt(next.slice(5, 7), 10);
            if (m >= 1 && m <= 12) onChange(next);
          }
        }}
        onBlur={() => {
          if (!ISO_MONTH.test(draft)) setDraft(value);
        }}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label={ariaLabel ? `${ariaLabel} calendar` : "Open month picker"}
            className="absolute right-1.5 size-8 rounded-lg text-muted-foreground hover:text-foreground"
          >
            <CalendarIcon className="size-4" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-3">
          <div className="mb-2 flex items-center justify-between">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t("datePicker.prevYear")}
              onClick={() => setYear((y) => y - 1)}
            >
              <ChevronLeft className="size-4" aria-hidden />
            </Button>
            <span className="font-mono text-sm font-semibold">{year}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={t("datePicker.nextYear")}
              onClick={() => setYear((y) => y + 1)}
            >
              <ChevronRight className="size-4" aria-hidden />
            </Button>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS.map((label, idx) => {
              const iso = `${year}-${pad2(idx + 1)}`;
              const selected = iso === value;
              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => {
                    onChange(iso);
                    setDraft(iso);
                    setOpen(false);
                  }}
                  className={cn(
                    "h-9 rounded-md text-xs font-medium transition-colors",
                    selected
                      ? "bg-primary font-semibold text-primary-foreground"
                      : "text-foreground hover:bg-accent",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
