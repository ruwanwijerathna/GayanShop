// Cash drawer shift history: past shifts in the same card-and-table layout as Bills and Products & Stock,
// with sorting, column visibility, search and pagination. Open a row for its Z-report and cash movements.
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { FileText, History as HistoryIcon, Search, X } from "lucide-react";
import { useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { DatePickerField } from "@/components/common/DatePicker";
import { SelectField } from "@/components/common/SelectField";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { DataTablePagination } from "@/components/data-table/DataTablePagination";
import { DataTableViewOptions } from "@/components/data-table/DataTableViewOptions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { HistoryFilter, SessionHistoryRow_Serialize as Row } from "@/db/bindings";
import { CommandError } from "@/db/client";
import { useBusinessToday, useCashHistory, useCashSessionReport } from "@/db/hooks";
import { translateError } from "@/i18n";
import { daysBefore } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { PrintZButton } from "./PrintZButton";
import { ZReportView } from "./ZReportView";

const FIELD = "h-12 text-base";
const FILTER_FIELD = "w-auto min-w-40 rounded-xl";
const PAGE_FETCH = 200;
const EMPTY_HISTORY: Row[] = [];
const SKELETON_ROWS = 6;
const HIDEABLE = [
  "date",
  "counter",
  "cashier",
  "status",
  "float",
  "sales",
  "expected",
  "counted",
  "difference",
] as const;

type Range = "7" | "30" | "90" | "all" | "custom";
const RANGE_DAYS = { "7": 7, "30": 30, "90": 90 } as const;

function Detail({ row, onClose }: { row: Row; onClose: () => void }) {
  const { t, i18n } = useTranslation("cash");
  const report = useCashSessionReport(row.session.id);
  const error = report.error instanceof CommandError ? translateError(i18n.t, report.error.error) : null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("history.detailTitle", { date: row.session.business_date, counter: row.device_code })}
          </DialogTitle>
          <DialogDescription>
            {t("history.columns.cashier")}: {row.session.opened_by_name}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {report.data && (
          <ZReportView
            report={report.data}
            actions={
              report.data.session.status === "closed" && (
                <PrintZButton sessionId={row.session.id} report={report.data} />
              )
            }
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CashHistory() {
  const today = useBusinessToday();
  return today.data ? <History today={today.data} /> : null;
}

function matchesSearch(r: Row, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const s = r.session;
  return (
    s.business_date.toLowerCase().includes(needle) ||
    r.device_code.toLowerCase().includes(needle) ||
    s.opened_by_name.toLowerCase().includes(needle) ||
    (s.closed_by_name?.toLowerCase().includes(needle) ?? false) ||
    (s.close_note?.toLowerCase().includes(needle) ?? false)
  );
}

function History({ today }: { today: string }) {
  "use no memo";
  const { t, i18n } = useTranslation(["cash", "common"]);
  const [text, setText] = useState("");
  const [range, setRange] = useState<Range>("30");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 25 });
  const [open, setOpen] = useState<Row | null>(null);

  const filter = useMemo<HistoryFilter>(() => {
    const base = { device_id: deviceId || null, variance_only: onlyDiff };
    if (range === "all") return { ...base, from: null, to: null };
    if (range === "custom") return { ...base, from: from || null, to: to || null };
    return { ...base, from: daysBefore(today, RANGE_DAYS[range] - 1), to: today };
  }, [range, from, to, deviceId, onlyDiff, today]);

  const history = useCashHistory(filter, PAGE_FETCH);
  const rows = history.data?.rows ?? EMPTY_HISTORY;
  const error = history.error instanceof CommandError ? translateError(i18n.t, history.error.error) : null;
  const locale = i18n.resolvedLanguage === "si" ? "si-LK" : "en-LK";

  const columnLabels: Record<string, string> = Object.fromEntries(
    HIDEABLE.map((id) => [id, t(`history.columns.${id}`)]),
  );

  const columns = useMemo<ColumnDef<Row>[]>(() => {
    const time = (iso: string) =>
      new Date(iso).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
      });
    return [
      {
        id: "date",
        accessorFn: (r) => r.session.opened_at,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("history.columns.date")} />,
        cell: ({ row }) => {
          const s = row.original.session;
          return (
            <span className="flex flex-col leading-tight tabular-nums">
              <span className="text-sm font-medium whitespace-nowrap">{s.business_date}</span>
              <span className="text-xs whitespace-nowrap text-muted-foreground">
                {time(s.opened_at)}–{s.closed_at ? time(s.closed_at) : t("history.status.open")}
              </span>
            </span>
          );
        },
      },
      {
        id: "counter",
        accessorFn: (r) => r.device_code,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("history.columns.counter")} />
        ),
        cell: ({ row }) => (
          <Badge variant="outline" className="font-mono font-medium">
            {row.original.device_code}
          </Badge>
        ),
      },
      {
        id: "cashier",
        accessorFn: (r) => r.session.opened_by_name,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("history.columns.cashier")} />
        ),
        cell: ({ row }) => {
          const s = row.original.session;
          return (
            <span className="flex flex-col leading-tight">
              <span className="text-sm font-medium">{s.opened_by_name}</span>
              {s.closed_by_name && s.closed_by_name !== s.opened_by_name && (
                <span className="text-xs text-muted-foreground">{s.closed_by_name}</span>
              )}
            </span>
          );
        },
      },
      {
        id: "status",
        accessorFn: (r) => r.session.status,
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("history.columns.status")} />,
        cell: ({ row }) => {
          const isOpen = row.original.session.status === "open";
          return (
            <Badge variant={isOpen ? "default" : "secondary"} className={!isOpen ? "font-normal" : undefined}>
              {t(`history.status.${isOpen ? "open" : "closed"}`)}
            </Badge>
          );
        },
      },
      {
        id: "float",
        accessorFn: (r) => r.session.opening_float,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("history.columns.float")} className="justify-end" />
        ),
        cell: ({ row }) => (
          <span className="block text-right font-mono text-sm whitespace-nowrap tabular-nums">
            {formatMoney(row.original.session.opening_float)}
          </span>
        ),
      },
      {
        id: "sales",
        accessorFn: (r) => r.sales_total,
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("history.columns.sales")} className="justify-end" />
        ),
        cell: ({ row }) => (
          <span className="flex flex-col items-end leading-tight tabular-nums">
            <span className="font-mono text-sm font-semibold whitespace-nowrap">
              {formatMoney(row.original.sales_total)}
            </span>
            <span className="text-xs whitespace-nowrap text-muted-foreground">
              {t("history.billsCount", { count: row.original.sales_count })}
            </span>
          </span>
        ),
      },
      {
        id: "expected",
        accessorFn: (r) => r.session.expected_cash ?? -1,
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title={t("history.columns.expected")}
            className="justify-end"
          />
        ),
        cell: ({ row }) => {
          const v = row.original.session.expected_cash;
          return (
            <span className="block text-right font-mono text-sm whitespace-nowrap tabular-nums">
              {v === null || v === undefined ? t("history.diff.none") : formatMoney(v)}
            </span>
          );
        },
      },
      {
        id: "counted",
        accessorFn: (r) => r.session.counted_cash ?? -1,
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title={t("history.columns.counted")}
            className="justify-end"
          />
        ),
        cell: ({ row }) => {
          const v = row.original.session.counted_cash;
          return (
            <span className="block text-right font-mono text-sm whitespace-nowrap tabular-nums">
              {v === null || v === undefined ? t("history.diff.none") : formatMoney(v)}
            </span>
          );
        },
      },
      {
        id: "difference",
        accessorFn: (r) => r.session.variance ?? 0,
        header: ({ column }) => (
          <DataTableColumnHeader
            column={column}
            title={t("history.columns.difference")}
            className="justify-end"
          />
        ),
        cell: ({ row }) => {
          const s = row.original.session;
          const v = s.variance;
          const label =
            v === null || v === undefined
              ? t("history.diff.none")
              : v === 0
                ? t("history.diff.exact")
                : v < 0
                  ? t("history.diff.short", { amount: formatMoney(-v) })
                  : t("history.diff.over", { amount: formatMoney(v) });
          return (
            <span className="flex flex-col items-end gap-0.5 leading-tight">
              <span
                className={cn(
                  "text-right font-mono text-sm font-medium whitespace-nowrap tabular-nums",
                  v !== null && v !== undefined && v < 0 && "text-destructive",
                  v !== null && v !== undefined && v > 0 && "text-amber-700 dark:text-amber-400",
                )}
              >
                {label}
              </span>
              {s.close_note && (
                <span className="max-w-44 truncate text-xs text-muted-foreground" title={s.close_note}>
                  {s.close_note}
                </span>
              )}
            </span>
          );
        },
      },
      {
        id: "actions",
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">{t("history.columns.actions")}</span>,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 rounded-xl text-muted-foreground"
            aria-label={t("history.actions.view", { date: row.original.session.business_date })}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(row.original);
            }}
          >
            <FileText aria-hidden />
          </Button>
        ),
      },
    ];
  }, [t, locale]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 is not React-Compiler-safe; opted out above
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: (r) => r.session.id,
    state: { sorting, globalFilter: text, columnVisibility, pagination },
    onSortingChange: setSorting,
    onGlobalFilterChange: setText,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: setPagination,
    globalFilterFn: (row, _colId, val) => matchesSearch(row.original, String(val ?? "")),
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const counters = history.data?.counters ?? [];
  const visibleColumns = table.getVisibleLeafColumns().length;
  const loading = history.isLoading;
  const hasFilters = text.trim() !== "" || range !== "30" || deviceId !== "" || onlyDiff;
  const resetPage = () => setPagination((p) => (p.pageIndex === 0 ? p : { ...p, pageIndex: 0 }));

  const activate = (e: KeyboardEvent<HTMLTableRowElement>, row: Row) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setOpen(row);
    }
  };

  return (
    <section className="flex flex-col gap-3" aria-label={t("history.title")}>
      <h2 className="text-lg font-semibold tracking-tight">{t("history.title")}</h2>

      {error && (
        <p role="alert" className="text-base text-destructive">
          {error}
        </p>
      )}

      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-col gap-3 border-b bg-muted/20 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                aria-label={t("history.searchLabel")}
                placeholder={t("history.searchPlaceholder")}
                className="h-12 rounded-xl bg-background pl-10 text-base"
                value={text}
                autoComplete="off"
                onChange={(e) => {
                  setText(e.target.value);
                  resetPage();
                }}
              />
            </div>
            <SelectField
              aria-label={t("history.range.label")}
              className={FILTER_FIELD}
              value={range}
              onValueChange={(v) => {
                setRange(v as Range);
                resetPage();
              }}
              options={(["7", "30", "90", "all", "custom"] as const).map((r) => ({
                value: r,
                label: t(`history.range.${r}`),
              }))}
            />
            {history.data?.all_counters && (
              <SelectField
                aria-label={t("history.counter")}
                className={FILTER_FIELD}
                value={deviceId}
                onValueChange={(v) => {
                  setDeviceId(v);
                  resetPage();
                }}
                options={[
                  { value: "", label: t("history.allCounters") },
                  ...counters.map((c) => ({ value: c.device_id, label: c.device_code })),
                ]}
              />
            )}
            <label className="flex min-h-12 cursor-pointer items-center gap-2.5 rounded-xl border bg-background px-3.5 text-sm font-medium">
              <Checkbox
                className="size-5"
                checked={onlyDiff}
                onCheckedChange={(v) => {
                  setOnlyDiff(v === true);
                  resetPage();
                }}
              />
              {t("history.onlyDifferences")}
            </label>
            {hasFilters && (
              <Button
                type="button"
                variant="ghost"
                size="pos"
                className="rounded-xl"
                onClick={() => {
                  setText("");
                  setRange("30");
                  setFrom("");
                  setTo("");
                  setDeviceId("");
                  setOnlyDiff(false);
                  resetPage();
                }}
              >
                {t("common:table.clearFilter")}
                <X aria-hidden />
              </Button>
            )}
            <div className="ml-auto">
              <DataTableViewOptions table={table} labels={columnLabels} />
            </div>
          </div>

          {range === "custom" && (
            <div className="grid gap-3 sm:grid-cols-2 md:max-w-md">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="history-from">{t("history.from")}</Label>
                <DatePickerField
                  id="history-from"
                  allowClear
                  className={`${FIELD} rounded-xl bg-background`}
                  value={from}
                  max={to || today}
                  onChange={(v) => {
                    setFrom(v);
                    resetPage();
                  }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="history-to">{t("history.to")}</Label>
                <DatePickerField
                  id="history-to"
                  allowClear
                  className={`${FIELD} rounded-xl bg-background`}
                  value={to}
                  min={from || undefined}
                  max={today}
                  onChange={(v) => {
                    setTo(v);
                    resetPage();
                  }}
                />
              </div>
            </div>
          )}
        </div>

        <Table role="grid" aria-label={t("history.title")} className="min-w-[920px]">
          <TableHeader className="bg-muted/40">
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                {group.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    scope="col"
                    aria-sort={
                      header.column.getIsSorted() === "asc"
                        ? "ascending"
                        : header.column.getIsSorted() === "desc"
                          ? "descending"
                          : undefined
                    }
                    className={cn(
                      "h-12",
                      header.column.id === "date" && "pl-4",
                      (header.column.id === "float" ||
                        header.column.id === "sales" ||
                        header.column.id === "expected" ||
                        header.column.id === "counted" ||
                        header.column.id === "difference") &&
                        "text-right",
                      header.column.id === "actions" && "w-14 pr-4 text-right",
                    )}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {loading &&
              Array.from({ length: SKELETON_ROWS }, (_, i) => (
                <TableRow key={i} className="h-14 hover:bg-transparent" aria-hidden>
                  {Array.from({ length: visibleColumns }, (_, j) => (
                    <TableCell key={j} className="py-2">
                      <Skeleton className="h-5 w-full max-w-28" />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            {!loading &&
              table.getRowModel().rows.map((row, i) => (
                <TableRow
                  key={row.id}
                  tabIndex={0}
                  className={cn(
                    "h-14 cursor-pointer outline-none focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-safe:animate-in motion-safe:fade-in-0",
                    row.original.session.status === "open" && "bg-primary/[0.03]",
                  )}
                  style={{ animationDelay: `${Math.min(i, 10) * 20}ms`, animationFillMode: "backwards" }}
                  onClick={() => setOpen(row.original)}
                  onKeyDown={(e) => activate(e, row.original)}
                >
                  {row.getVisibleCells().map((cell) => {
                    const id = cell.column.id;
                    return (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          "py-2",
                          id === "date" && "pl-4",
                          (id === "float" ||
                            id === "sales" ||
                            id === "expected" ||
                            id === "counted" ||
                            id === "difference") &&
                            "text-right",
                          id === "actions" && "w-14 pr-4 text-right",
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            {!loading && table.getFilteredRowModel().rows.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={visibleColumns} className="py-16">
                  <div className="flex flex-col items-center gap-2 text-center text-muted-foreground">
                    <span className="flex size-12 items-center justify-center rounded-full bg-muted">
                      <HistoryIcon aria-hidden className="size-6" />
                    </span>
                    <span>{t("history.empty")}</span>
                  </div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {loading && <p className="sr-only">{t("common:table.loading")}</p>}

        <DataTablePagination table={table} />
      </Card>

      {open && <Detail row={open} onClose={() => setOpen(null)} />}
    </section>
  );
}
