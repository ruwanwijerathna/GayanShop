// Reports (doc §5, REPORT_SALES): any §5.2 period, a counter filter and the previous equivalent period for
// comparison. The §5.1 metrics (P&L lines need REPORT_FINANCIAL + VIEW_COST; Rust leaves them empty
// otherwise), payments by method, sales by product / category, and voids by reason and approver.
// Charts (doc §1.4): sales trend with the previous period, revenue vs expenses, and payment methods.
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { ChevronDown, ChevronUp, FileText, MoreVertical, Printer, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Can } from "@/components/auth/Can";
import { PaymentDonut } from "@/components/charts/PaymentDonut";
import { RevenueExpenseBar } from "@/components/charts/RevenueExpenseBar";
import { SalesTrendArea } from "@/components/charts/SalesTrendArea";
import { SelectField } from "@/components/common/SelectField";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { DataTablePagination } from "@/components/data-table/DataTablePagination";
import { DataTableViewOptions } from "@/components/data-table/DataTableViewOptions";
import { ExportMenuItem } from "@/components/export/ExportButton";
import { PeriodPicker, periodFor } from "@/components/period/PeriodPicker";
import { usePrintReceiptStore } from "@/components/receipt/PrintableReceiptPortal";
import { ReportPreviewDialog } from "@/components/receipt/ReportPreviewDialog";
import type { ReportPrintPayload } from "@/components/receipt/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type {
  FinancialSummary_Serialize as FinancialSummary,
  Granularity,
  Period,
  SalesByRow_Serialize as SalesByRow,
  SalesDimension,
} from "@/db/bindings";
import { commands } from "@/db/bindings";
import { CommandError } from "@/db/client";
import {
  exportPdfBytes,
  useBusinessToday,
  usePrinterProfile,
  useReceiptHeader,
  useReportDevices,
  useReportSalesBy,
  useReportSummary,
  useReportTrend,
  useReportVoids,
} from "@/db/hooks";
import { translateError } from "@/i18n";
import { playCue } from "@/lib/audio";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  CashVarianceSection,
  HourlySalesSection,
  ReturnsSection,
  StaffPerformanceSection,
  StockHealthSection,
} from "./ExtendedReports";
import { buildFullReportPdf } from "./lib/reportPdf";

const DIMENSIONS: SalesDimension[] = ["product", "category"];
const EMPTY_SALES_BY: SalesByRow[] = [];

/** `2_550` bp → `25.5%` (negative margins keep their sign). */
export function formatBp(bp: number): string {
  const sign = bp < 0 ? "-" : "";
  const abs = Math.abs(bp);
  return `${sign}${Math.trunc(abs / 100)}.${Math.trunc((abs % 100) / 10)}%`;
}

/** Change vs the previous period in basis points (`null` when there is nothing to compare with). */
export function changeBp(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.trunc(((current - previous) * 10_000) / Math.abs(previous));
}

type Line = {
  key: string;
  money: boolean;
  get: (s: FinancialSummary) => number | null;
  strong?: boolean;
  detail?: boolean;
};

const LINES: Line[] = [
  { key: "sales_count", money: false, get: (s) => s.sales_count },
  { key: "gross_sales", money: true, get: (s) => s.gross_sales },
  { key: "discounts", money: true, get: (s) => s.discounts },
  { key: "net_sales", money: true, get: (s) => s.net_sales, strong: true },
  { key: "avg_basket", money: true, get: (s) => s.avg_basket },
  { key: "cogs", money: true, get: (s) => s.cogs },
  { key: "gross_profit", money: true, get: (s) => s.gross_profit, strong: true },
  { key: "net_profit", money: true, get: (s) => s.net_profit, strong: true },
  { key: "tax_collected", money: true, get: (s) => s.tax_collected, detail: true },
  { key: "stock_write_offs", money: true, get: (s) => s.stock_write_offs, detail: true },
  { key: "operating_expenses", money: true, get: (s) => s.operating_expenses, detail: true },
  { key: "quick_sale_net", money: true, get: (s) => s.quick_sale_net, detail: true },
  { key: "unknown_cost_net", money: true, get: (s) => s.unknown_cost_net, detail: true },
  { key: "void_count", money: false, get: (s) => s.void_count, detail: true },
  { key: "void_value", money: true, get: (s) => s.void_value, detail: true },
];

function ErrorText({ error }: { error: unknown }) {
  const { i18n } = useTranslation();
  if (!(error instanceof CommandError)) return null;
  return (
    <p role="alert" className="text-base text-destructive">
      {translateError(i18n.t, error.error)}
    </p>
  );
}

function fmt(v: number | null, money: boolean): string {
  if (v === null) return "—";
  return money ? formatMoney(v) : String(v);
}

function Pnl({
  current,
  previous,
  showDetails,
}: {
  current: FinancialSummary;
  previous: FinancialSummary | null;
  showDetails: boolean;
}) {
  const { t } = useTranslation("reports");
  const lines = LINES.filter((l) => l.get(current) !== null && (showDetails || !l.detail));
  return (
    <Table aria-label={t("pnl.title")}>
      <TableHeader className="bg-muted/40">
        <TableRow>
          <TableHead className="px-4 py-2.5 font-semibold">{t("pnl.metric")}</TableHead>
          <TableHead className="px-4 py-2.5 text-right font-semibold">{t("pnl.current")}</TableHead>
          {previous && (
            <TableHead className="px-4 py-2.5 text-right font-semibold">{t("pnl.previous")}</TableHead>
          )}
          {previous && (
            <TableHead className="px-4 py-2.5 text-right font-semibold">{t("pnl.change")}</TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((l) => {
          const cur = l.get(current);
          const prev = previous ? l.get(previous) : null;
          const change = cur !== null && prev !== null ? changeBp(cur, prev) : null;
          return (
            <TableRow key={l.key} className={cn(l.strong && "bg-muted/20 font-semibold")}>
              <TableCell className="px-4 py-2.5">{t(`metrics.${l.key}`)}</TableCell>
              <TableCell className="px-4 py-2.5 text-right font-mono tabular-nums">
                {fmt(cur, l.money)}
              </TableCell>
              {previous && (
                <TableCell className="px-4 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                  {fmt(prev, l.money)}
                </TableCell>
              )}
              {previous && (
                <TableCell
                  className={cn(
                    "px-4 py-2.5 text-right font-mono tabular-nums",
                    change !== null && change < 0 && "text-destructive",
                    change !== null && change > 0 && "text-success-foreground",
                  )}
                >
                  {change === null ? "—" : formatBp(change)}
                </TableCell>
              )}
            </TableRow>
          );
        })}
        {current.gross_margin_bp !== null && (
          <TableRow>
            <TableCell className="px-4 py-2.5">{t("metrics.gross_margin")}</TableCell>
            <TableCell className="px-4 py-2.5 text-right font-mono tabular-nums">
              {formatBp(current.gross_margin_bp)}
            </TableCell>
            {previous && (
              <TableCell className="px-4 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                {previous.gross_margin_bp === null ? "—" : formatBp(previous.gross_margin_bp)}
              </TableCell>
            )}
            {previous && <TableCell className="px-4 py-2.5" />}
          </TableRow>
        )}
        {showDetails && (
          <TableRow>
            <TableCell className="px-4 py-2.5">{t("metrics.customer_attached")}</TableCell>
            <TableCell className="px-4 py-2.5 text-right font-mono tabular-nums">
              {formatBp(current.customer_attached_bp)}
            </TableCell>
            {previous && (
              <TableCell className="px-4 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                {formatBp(previous.customer_attached_bp)}
              </TableCell>
            )}
            {previous && <TableCell className="px-4 py-2.5" />}
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}

function SalesBy({ period, deviceId }: { period: Period; deviceId: string | null }) {
  const { t } = useTranslation("reports");
  const [dimension, setDimension] = useState<SalesDimension>("product");
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const rowsQuery = useReportSalesBy(period, deviceId, dimension);
  const rows = rowsQuery.data ?? EMPTY_SALES_BY;
  const none = t(`salesBy.none.${dimension}`);
  const hasCost = useMemo(() => rows.some((r) => r.cost !== null), [rows]);

  const columns = useMemo<ColumnDef<SalesByRow>[]>(() => {
    const base: ColumnDef<SalesByRow>[] = [
      {
        id: "label",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t(`salesBy.by.${dimension}`)} />
        ),
        accessorFn: (r) => r.label ?? none,
        cell: ({ row }) => (
          <span className="font-medium">{row.original.label ?? none}</span>
        ),
      },
      {
        id: "qty",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("salesBy.qty")} className="justify-end" />
        ),
        accessorFn: (r) => r.qty,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.qty}</span>
        ),
      },
      {
        id: "net",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("salesBy.net")} className="justify-end" />
        ),
        accessorFn: (r) => r.net,
        cell: ({ row }) => (
          <span className="block text-right font-mono font-medium tabular-nums">
            {formatMoney(row.original.net)}
          </span>
        ),
      },
    ];
    if (hasCost) {
      base.push({
        id: "profit",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("salesBy.profit")} className="justify-end" />
        ),
        accessorFn: (r) => (r.cost === null ? null : r.net - r.cost),
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">
            {row.original.cost === null ? "—" : formatMoney(row.original.net - row.original.cost)}
          </span>
        ),
      });
    }
    return base;
  }, [t, dimension, none, hasCost]);

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, columnVisibility, globalFilter: search },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setSearch,
    globalFilterFn: (row, _colId, filterValue) => {
      const q = String(filterValue ?? "").trim().toLowerCase();
      if (!q) return true;
      return (row.original.label ?? none).toLowerCase().includes(q);
    },
    getRowId: (r) => r.id ?? "none",
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 20 } },
  });

  return (
    <section aria-label={t("salesBy.title")}>
      <Card className="gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 p-4">
          <h2 className="text-lg font-semibold">{t("salesBy.title")}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 sm:w-64">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Label htmlFor="sales-by-search" className="sr-only">
                {t("salesBy.searchPlaceholder")}
              </Label>
              <Input
                id="sales-by-search"
                type="search"
                placeholder={t("salesBy.searchPlaceholder")}
                className="h-12 rounded-xl pl-9 text-base"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <SelectField
              aria-label={t("salesBy.title")}
              value={dimension}
              onValueChange={(v) => setDimension(v as SalesDimension)}
              options={DIMENSIONS.map((d) => ({ value: d, label: t(`salesBy.by.${d}`) }))}
              className="w-auto min-w-36 rounded-xl"
            />
            <DataTableViewOptions
              table={table}
              labels={{
                label: t(`salesBy.by.${dimension}`),
                qty: t("salesBy.qty"),
                net: t("salesBy.net"),
                profit: t("salesBy.profit"),
              }}
            />
          </div>
        </div>

        <ErrorText error={rowsQuery.error} />

        <div className="overflow-x-auto">
          <Table aria-label={t("salesBy.title")}>
            <TableHeader className="bg-muted/40">
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((header) => (
                    <TableHead key={header.id} className="px-4 py-2">
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {rowsQuery.isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    {columns.map((c) => (
                      <TableCell key={c.id} className="px-4 py-3">
                        <Skeleton className="h-5 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                    {t("empty")}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="px-4 py-3">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <DataTablePagination table={table} />
      </Card>
    </section>
  );
}

function Voids({ period, deviceId }: { period: Period; deviceId: string | null }) {
  const { t } = useTranslation("reports");
  const v = useReportVoids(period, deviceId);
  if (!v.data) return <ErrorText error={v.error} />;
  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5 shadow-sm"
      aria-label={t("voids.title")}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("voids.title")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("voids.summary", { count: v.data.count, value: formatMoney(v.data.value) })}
        </p>
      </div>
      {v.data.count > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-border/60 bg-background/40 p-3.5">
            <table className="w-full text-left text-sm" aria-label={t("voids.byReason")}>
              <thead className="border-b border-border/60 text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 font-medium">{t("voids.byReason")}</th>
                  <th className="text-right font-medium">{t("voids.count")}</th>
                  <th className="text-right font-medium">{t("voids.value")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {v.data.by_reason.map((g) => (
                  <tr key={g.key} className="h-9">
                    <td>{t(`voids.reasons.${g.key}`)}</td>
                    <td className="text-right font-mono tabular-nums">{g.count}</td>
                    <td className="text-right font-mono tabular-nums">{formatMoney(g.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rounded-lg border border-border/60 bg-background/40 p-3.5">
            <table className="w-full text-left text-sm" aria-label={t("voids.byApprover")}>
              <thead className="border-b border-border/60 text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 font-medium">{t("voids.byApprover")}</th>
                  <th className="text-right font-medium">{t("voids.count")}</th>
                  <th className="text-right font-medium">{t("voids.value")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {v.data.by_approver.map((g) => (
                  <tr key={g.key} className="h-9">
                    <td>{g.label ?? g.key}</td>
                    <td className="text-right font-mono tabular-nums">{g.count}</td>
                    <td className="text-right font-mono tabular-nums">{formatMoney(g.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

/** Trend buckets per period: a day has no trend; up to a month by day; longer by month. */
export function trendGranularity(period: Period): Granularity | null {
  switch (period.kind) {
    case "day":
      return null;
    case "week":
    case "month":
      return "day";
    case "custom": {
      const days = (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000;
      return days <= 62 ? "day" : days <= 366 ? "week" : "month";
    }
    case "year":
    case "all_time":
      return "month";
  }
}

function Charts({
  period,
  deviceId,
  compare,
  payments,
}: {
  period: Period;
  deviceId: string | null;
  compare: boolean;
  payments: FinancialSummary["payments"];
}) {
  const granularity = trendGranularity(period);
  const trend = useReportTrend(period, deviceId, granularity ?? "day", compare && period.kind !== "all_time");
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {granularity && trend.data && (
        <>
          <div className="rounded-xl border border-border bg-card p-5 shadow-sm lg:col-span-2">
            <SalesTrendArea current={trend.data.current} previous={trend.data.previous} />
          </div>
          <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <RevenueExpenseBar points={trend.data.current} />
          </div>
        </>
      )}
      <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
        <PaymentDonut payments={payments} />
      </div>
    </div>
  );
}

function Reports({ today }: { today: string }) {
  const { t } = useTranslation("reports");
  const [period, setPeriod] = useState<Period>(() => periodFor("day", today));
  const [deviceId, setDeviceId] = useState("");
  const [compare, setCompare] = useState(true);
  const [showPnlDetails, setShowPnlDetails] = useState(false);
  const [printPreview, setPrintPreview] = useState<ReportPrintPayload | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const devices = useReportDevices();
  const printerProfile = usePrinterProfile();
  const header = useReceiptHeader();
  const summary = useReportSummary(period, deviceId || null, compare && period.kind !== "all_time");
  const s = summary.data;

  const periodLabel = s?.current.range.from
    ? `${s.current.range.from} – ${s.current.range.to}`
    : period.kind === "all_time"
      ? t("allTime")
      : today;
  const scopeLabel =
    deviceId === ""
      ? t("wholeStore")
      : (devices.data?.find((d) => d.device_id === deviceId)?.device_code ?? deviceId);

  const previewBeforePrint =
    Boolean(printerProfile.data?.preview_before_print) ||
    localStorage.getItem("pos_preview_receipt") === "true";

  const handlePrint = (payload: ReportPrintPayload) => {
    if (previewBeforePrint) {
      setPrintPreview(payload);
      return;
    }
    usePrintReceiptStore.getState().printTemplate({ type: "report_summary", data: payload }, { reprint: false });
    playCue("tick");
    toast.success(t("printSent"));
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const dev = deviceId || null;
      const [staffRes, returnsRes, hourlyRes, stockRes, cashRes] = await Promise.all([
        commands.reportStaffPerformance(period, dev),
        commands.reportReturns(period, dev),
        commands.reportHourlySales(period, dev),
        commands.reportStockHealth(30),
        commands.reportCashVariance(period, dev),
      ]);
      const bytes = buildFullReportPdf({
        storeName: header.data?.store_name ?? "GayanShop",
        periodLabel,
        scopeLabel,
        summary: s?.current ?? null,
        staff: staffRes.status === "ok" ? staffRes.data : [],
        returnsReport: returnsRes.status === "ok" ? returnsRes.data : null,
        hourly: hourlyRes.status === "ok" ? hourlyRes.data : [],
        stockHealth: stockRes.status === "ok" ? stockRes.data : null,
        cashVariance: cashRes.status === "ok" ? cashRes.data : null,
      });
      const savedPath = await exportPdfBytes(`gayanshop-reports-${today}.pdf`, bytes);
      if (savedPath) toast.success(t("pdfSaved", { path: savedPath }));
    } catch {
      toast.error(t("pdfFailed"));
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <section className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-pos"
              className="rounded-xl data-[state=open]:bg-accent"
              aria-label={t("title")}
            >
              <MoreVertical aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              className="min-h-11"
              disabled={exportingPdf}
              onSelect={() => void handleExportPdf()}
            >
              <FileText aria-hidden />
              {t("exportPdf")}
            </DropdownMenuItem>
            <Can perm="DATA_EXPORT">
              <DropdownMenuSeparator />
              <ExportMenuItem kind="sales_by_product" period={period} />
              <ExportMenuItem kind="stock_movements" period={period} />
            </Can>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <Card className="gap-3 p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PeriodPicker value={period} onChange={setPeriod} today={today} variant="select" />
          <div className="flex flex-wrap items-center gap-3">
            <SelectField
              id="report-device"
              aria-label={t("counter")}
              value={deviceId}
              onValueChange={setDeviceId}
              options={[
                { value: "", label: t("wholeStore") },
                ...(devices.data ?? []).map((d) => ({ value: d.device_id, label: d.device_code })),
              ]}
              className="w-auto min-w-44 rounded-xl"
            />
            <label className="flex min-h-12 items-center gap-2.5 px-1 text-sm font-medium">
              <Checkbox
                className="size-5"
                checked={compare}
                disabled={period.kind === "all_time"}
                onCheckedChange={(v) => setCompare(v === true)}
              />
              {t("compare")}
            </label>
          </div>
        </div>
        {deviceId !== "" && <p className="text-xs text-muted-foreground">{t("storeWideNote")}</p>}
      </Card>

      <ErrorText error={summary.error} />

      {s && (
        <dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {(
            [
              { key: "net_sales", value: s.current.net_sales, prev: s.previous?.net_sales ?? null, money: true },
              { key: "sales_count", value: s.current.sales_count, prev: s.previous?.sales_count ?? null, money: false },
              { key: "avg_basket", value: s.current.avg_basket, prev: s.previous?.avg_basket ?? null, money: true },
              ...(s.current.gross_profit !== null
                ? [
                    {
                      key: "gross_profit",
                      value: s.current.gross_profit,
                      prev: s.previous?.gross_profit ?? null,
                      money: true,
                    },
                  ]
                : []),
            ] as const
          ).map((kpi) => {
            const pct = kpi.prev !== null ? changeBp(kpi.value, kpi.prev) : null;
            return (
              <div key={kpi.key} className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 shadow-sm">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t(`dashboard.kpis.${kpi.key}`)}
                </dt>
                <dd className="font-mono text-2xl font-semibold tabular-nums">
                  {kpi.money ? formatMoney(kpi.value) : kpi.value}
                </dd>
                {pct !== null && (
                  <dd
                    className={cn(
                      "font-mono text-xs font-medium",
                      pct < 0 ? "text-destructive" : "text-success-foreground",
                    )}
                  >
                    {pct > 0 ? "+" : ""}
                    {formatBp(pct)}
                  </dd>
                )}
              </div>
            );
          })}
        </dl>
      )}

      {s && (
        <div className="grid gap-5 items-start xl:grid-cols-[1fr_24rem]">
          <section aria-label={t("pnl.title")}>
            <Card className="gap-0 overflow-hidden py-0 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold">{t("pnl.title")}</h2>
                  <span className="rounded-full bg-muted px-3 py-0.5 font-mono text-xs text-muted-foreground">
                    {s.current.range.from ? `${s.current.range.from} – ${s.current.range.to}` : t("allTime")}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 rounded-lg text-xs"
                    onClick={() =>
                      handlePrint({ section: "pnl", periodLabel, scopeLabel, current: s.current })
                    }
                  >
                    <Printer className="size-3.5" aria-hidden />
                    {t("printReceipt")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 gap-1 text-xs text-muted-foreground"
                    onClick={() => setShowPnlDetails((v) => !v)}
                  >
                    {showPnlDetails ? (
                      <>
                        <ChevronUp className="size-3.5" aria-hidden />
                        {t("pnl.hideDetails")}
                      </>
                    ) : (
                      <>
                        <ChevronDown className="size-3.5" aria-hidden />
                        {t("pnl.showDetails")}
                      </>
                    )}
                  </Button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <Pnl current={s.current} previous={s.previous} showDetails={showPnlDetails} />
              </div>
              {(s.current.cogs === null ||
                (s.current.unknown_cost_net > 0 && s.current.cogs !== null)) && (
                <div className="flex flex-col gap-1 border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
                  {s.current.cogs === null && <p>{t("noCosts")}</p>}
                  {s.current.unknown_cost_net > 0 && s.current.cogs !== null && (
                    <p>{t("unknownCostNote")}</p>
                  )}
                </div>
              )}
            </Card>
          </section>

          <section aria-label={t("payments.title")}>
            <Card className="gap-0 overflow-hidden py-0 shadow-sm">
              <div className="border-b border-border/60 p-4">
                <h2 className="text-lg font-semibold">{t("payments.title")}</h2>
              </div>
              {s.current.payments.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">{t("empty")}</p>
              ) : (
                <ul className="divide-y divide-border/50 px-4 text-sm">
                  {s.current.payments.map((p) => (
                    <li key={p.method} className="flex h-11 items-center gap-2">
                      <span className="flex-1 font-medium">
                        {t(`payments.methods.${p.method}`, { defaultValue: p.method })}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">×{p.count}</span>
                      <span className="w-32 text-right font-mono font-medium tabular-nums">
                        {formatMoney(p.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        </div>
      )}

      {s && (
        <Charts period={period} deviceId={deviceId || null} compare={compare} payments={s.current.payments} />
      )}
      <SalesBy period={period} deviceId={deviceId || null} />
      <Voids period={period} deviceId={deviceId || null} />
      <StaffPerformanceSection
        period={period}
        deviceId={deviceId || null}
        periodLabel={periodLabel}
        scopeLabel={scopeLabel}
        onPrint={handlePrint}
      />
      <HourlySalesSection
        period={period}
        deviceId={deviceId || null}
        periodLabel={periodLabel}
        scopeLabel={scopeLabel}
        onPrint={handlePrint}
      />
      <ReturnsSection
        period={period}
        deviceId={deviceId || null}
        periodLabel={periodLabel}
        scopeLabel={scopeLabel}
        onPrint={handlePrint}
      />
      <StockHealthSection periodLabel={periodLabel} scopeLabel={scopeLabel} onPrint={handlePrint} />
      <CashVarianceSection
        period={period}
        deviceId={deviceId || null}
        periodLabel={periodLabel}
        scopeLabel={scopeLabel}
        onPrint={handlePrint}
      />
      <ReportPreviewDialog report={printPreview} onClose={() => setPrintPreview(null)} />
    </section>
  );
}

export function ReportsScreen() {
  const today = useBusinessToday();
  return today.data ? <Reports today={today.data} /> : null;
}
