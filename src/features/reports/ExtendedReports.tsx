import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { DataTablePagination } from "@/components/data-table/DataTablePagination";
import { SelectField } from "@/components/common/SelectField";
import type { ReportPrintPayload } from "@/components/receipt/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type {
  CashVarianceRow,
  HourlySalesRow,
  Period,
  ReturnedProductRow_Serialize as ReturnedProductRow,
  StaffPerformanceRow_Serialize as StaffPerformanceRow,
  StockHealthRow_Serialize as StockHealthRow,
} from "@/db/bindings";
import {
  useReportCashVariance,
  useReportHourlySales,
  useReportReturns,
  useReportStaffPerformance,
  useReportStockHealth,
} from "@/db/hooks";
import { tooltipMoney } from "@/components/charts/format";
import { scaleDisplayInt } from "@/lib/displayFactor";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

const EMPTY_STAFF: StaffPerformanceRow[] = [];
const EMPTY_RETURNS: ReturnedProductRow[] = [];
const EMPTY_HOURLY: HourlySalesRow[] = [];
const EMPTY_STOCK: StockHealthRow[] = [];
const EMPTY_CASH: CashVarianceRow[] = [];

function fmtHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00 ${suffix}`;
}

function PrintReceiptBtn({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const { t } = useTranslation("reports");
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled}
      className="h-8 gap-1.5 rounded-lg text-xs"
      onClick={onClick}
    >
      <Printer className="size-3.5" aria-hidden />
      {t("printReceipt")}
    </Button>
  );
}

export function StaffPerformanceSection({
  period,
  deviceId,
  periodLabel,
  scopeLabel,
  onPrint,
  displayFactorPct = 100,
  role,
}: {
  period: Period;
  deviceId: string | null;
  periodLabel: string;
  scopeLabel: string;
  onPrint: (payload: ReportPrintPayload) => void;
  displayFactorPct?: number;
  role?: string | null;
}) {
  "use no memo";
  const { t } = useTranslation("reports");
  const query = useReportStaffPerformance(period, deviceId);
  const rows = query.data ?? EMPTY_STAFF;
  const [sorting, setSorting] = useState<SortingState>([]);

  const columns = useMemo<ColumnDef<StaffPerformanceRow>[]>(
    () => [
      {
        id: "staff_name",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("staffReport.staff")} />,
        accessorFn: (r) => r.staff_name,
        cell: ({ row }) => (
          <span className="font-medium">
            {row.original.staff_no !== null && (
              <span className="mr-1.5 font-mono text-xs text-muted-foreground">#{row.original.staff_no}</span>
            )}
            {row.original.staff_name}
          </span>
        ),
      },
      {
        id: "sales_count",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("staffReport.bills")} className="justify-end" />
        ),
        accessorFn: (r) => r.sales_count,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.sales_count}</span>
        ),
      },
      {
        id: "items_sold",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("staffReport.items")} className="justify-end" />
        ),
        accessorFn: (r) => r.items_sold,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.items_sold}</span>
        ),
      },
      {
        id: "discounts",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("staffReport.discounts")} className="justify-end" />
        ),
        accessorFn: (r) => scaleDisplayInt(r.discounts, displayFactorPct, role),
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">
            {formatMoney(scaleDisplayInt(row.original.discounts, displayFactorPct, role))}
          </span>
        ),
      },
      {
        id: "net_sales",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("staffReport.netSales")} className="justify-end" />
        ),
        accessorFn: (r) => scaleDisplayInt(r.net_sales, displayFactorPct, role),
        cell: ({ row }) => (
          <span className="block text-right font-mono font-semibold tabular-nums">
            {formatMoney(scaleDisplayInt(row.original.net_sales, displayFactorPct, role))}
          </span>
        ),
      },
      {
        id: "avg_basket",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("staffReport.avgBill")} className="justify-end" />
        ),
        accessorFn: (r) => scaleDisplayInt(r.avg_basket, displayFactorPct, role),
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">
            {formatMoney(scaleDisplayInt(row.original.avg_basket, displayFactorPct, role))}
          </span>
        ),
      },
      {
        id: "void_count",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("staffReport.voids")} className="justify-end" />
        ),
        accessorFn: (r) => r.void_count,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.void_count}</span>
        ),
      },
    ],
    [t, displayFactorPct, role],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 is not React-Compiler-safe; opted out above
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId: (r) => r.staff_id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  return (
    <section aria-label={t("staffReport.title")}>
      <Card className="gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 p-4">
          <h2 className="text-lg font-semibold">{t("staffReport.title")}</h2>
          <PrintReceiptBtn onClick={() => onPrint({ section: "staff", periodLabel, scopeLabel, rows })} />
        </div>
        <div className="overflow-x-auto">
          <Table aria-label={t("staffReport.title")}>
            <TableHeader className="bg-muted/40">
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((h) => (
                    <TableHead key={h.id} className="px-4 py-2">
                      {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-20 text-center text-muted-foreground">
                    {t("empty")}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="px-4 py-2.5">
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

export function ReturnsSection({
  period,
  deviceId,
  periodLabel,
  scopeLabel,
  onPrint,
  displayFactorPct = 100,
  role,
}: {
  period: Period;
  deviceId: string | null;
  periodLabel: string;
  scopeLabel: string;
  onPrint: (payload: ReportPrintPayload) => void;
  displayFactorPct?: number;
  role?: string | null;
}) {
  "use no memo";
  const { t } = useTranslation("reports");
  const query = useReportReturns(period, deviceId);
  const report = query.data;
  const rows = report?.top_products ?? EMPTY_RETURNS;
  const [sorting, setSorting] = useState<SortingState>([]);

  const columns = useMemo<ColumnDef<ReturnedProductRow>[]>(
    () => [
      {
        id: "product_name",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("returnsReport.product")} />,
        accessorFn: (r) => r.product_name,
        cell: ({ row }) => <span className="font-medium">{row.original.product_name}</span>,
      },
      {
        id: "qty",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("returnsReport.qty")} className="justify-end" />
        ),
        accessorFn: (r) => r.qty,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.qty}</span>
        ),
      },
      {
        id: "credit",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("returnsReport.credit")} className="justify-end" />
        ),
        accessorFn: (r) => scaleDisplayInt(r.credit, displayFactorPct, role),
        cell: ({ row }) => (
          <span className="block text-right font-mono font-medium tabular-nums">
            {formatMoney(scaleDisplayInt(row.original.credit, displayFactorPct, role))}
          </span>
        ),
      },
    ],
    [t, displayFactorPct, role],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 is not React-Compiler-safe; opted out above
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId: (r) => r.product_id ?? r.product_name,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  return (
    <section aria-label={t("returnsReport.title")}>
      <Card className="gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 p-4">
          <h2 className="text-lg font-semibold">{t("returnsReport.title")}</h2>
          <PrintReceiptBtn
            disabled={!report}
            onClick={() => report && onPrint({ section: "returns", periodLabel, scopeLabel, report })}
          />
        </div>
        {report && (
          <dl className="grid grid-cols-2 gap-3 border-b border-border/60 p-4 sm:grid-cols-4">
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("returnsReport.exchanges")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">{report.exchange_count}</dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("returnsReport.units")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">{report.returned_items}</dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("returnsReport.totalCredit")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">
                {formatMoney(scaleDisplayInt(report.exchange_credit, displayFactorPct, role))}
              </dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("returnsReport.late")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">{report.late_exchanges}</dd>
            </div>
          </dl>
        )}
        <div className="overflow-x-auto">
          <Table aria-label={t("returnsReport.title")}>
            <TableHeader className="bg-muted/40">
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((h) => (
                    <TableHead key={h.id} className="px-4 py-2">
                      {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-20 text-center text-muted-foreground">
                    {t("empty")}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="px-4 py-2.5">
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

export function HourlySalesSection({
  period,
  deviceId,
  periodLabel,
  scopeLabel,
  onPrint,
  displayFactorPct = 100,
  role,
}: {
  period: Period;
  deviceId: string | null;
  periodLabel: string;
  scopeLabel: string;
  onPrint: (payload: ReportPrintPayload) => void;
  displayFactorPct?: number;
  role?: string | null;
}) {
  const { t } = useTranslation("reports");
  const query = useReportHourlySales(period, deviceId);
  const rows = query.data ?? EMPTY_HOURLY;
  const chartData = useMemo(
    () =>
      rows.map((r) => ({
        label: fmtHour(r.hour),
        net_sales: scaleDisplayInt(r.net_sales, displayFactorPct, role),
        sales_count: r.sales_count,
      })),
    [rows, displayFactorPct, role],
  );
  const peak = useMemo(() => {
    return rows.reduce<(typeof rows)[number] | null>(
      (best, r) => (best === null || r.net_sales > best.net_sales ? r : best),
      null,
    );
  }, [rows]);

  return (
    <section aria-label={t("hourlyReport.title")}>
      <Card className="gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{t("hourlyReport.title")}</h2>
            {peak && (
              <Badge variant="secondary" className="font-mono text-xs">
                {t("hourlyReport.peak", {
                  hour: fmtHour(peak.hour),
                  amount: formatMoney(scaleDisplayInt(peak.net_sales, displayFactorPct, role)),
                })}
              </Badge>
            )}
          </div>
          <PrintReceiptBtn onClick={() => onPrint({ section: "hourly", periodLabel, scopeLabel, rows })} />
        </div>
        {rows.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <div className="p-4">
            <ChartContainer
              config={{ net_sales: { label: t("hourlyReport.netSales"), color: "var(--chart-1)" } }}
              className="aspect-auto h-56 w-full"
            >
              <BarChart data={chartData}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={12} />
                <YAxis
                  tickFormatter={(v: number) => `${Math.round(v / 100)}`}
                  width={64}
                  tickLine={false}
                  axisLine={false}
                />
                <ChartTooltip content={<ChartTooltipContent formatter={(v) => tooltipMoney(v)} />} />
                <Bar dataKey="net_sales" fill="var(--color-net_sales)" radius={4} />
              </BarChart>
            </ChartContainer>
          </div>
        )}
      </Card>
    </section>
  );
}

export function StockHealthSection({
  periodLabel,
  scopeLabel,
  onPrint,
  displayFactorPct = 100,
  role,
}: {
  periodLabel: string;
  scopeLabel: string;
  onPrint: (payload: ReportPrintPayload) => void;
  displayFactorPct?: number;
  role?: string | null;
}) {
  "use no memo";
  const { t } = useTranslation("reports");
  const query = useReportStockHealth(30);
  const report = query.data;
  const [view, setView] = useState<"low" | "dead">("low");
  const [sorting, setSorting] = useState<SortingState>([]);
  const rows = view === "low" ? (report?.low_stock ?? EMPTY_STOCK) : (report?.dead_stock ?? EMPTY_STOCK);

  const columns = useMemo<ColumnDef<StockHealthRow>[]>(
    () => [
      {
        id: "name",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("stockHealth.product")} />,
        accessorFn: (r) => r.name,
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.name}</span>
            {row.original.category_name && (
              <span className="text-xs text-muted-foreground">{row.original.category_name}</span>
            )}
          </div>
        ),
      },
      {
        id: "on_hand",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("stockHealth.onHand")} className="justify-end" />
        ),
        accessorFn: (r) => r.on_hand,
        cell: ({ row }) => (
          <span
            className={cn(
              "block text-right font-mono font-semibold tabular-nums",
              row.original.on_hand <= 0 && "text-destructive",
            )}
          >
            {row.original.on_hand}
          </span>
        ),
      },
      {
        id: "stock_value",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("stockHealth.value")} className="justify-end" />
        ),
        accessorFn: (r) =>
          r.stock_value !== null ? scaleDisplayInt(r.stock_value, displayFactorPct, role) : -1,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">
            {row.original.stock_value !== null
              ? formatMoney(scaleDisplayInt(row.original.stock_value, displayFactorPct, role))
              : "—"}
          </span>
        ),
      },
      {
        id: "last_sold",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("stockHealth.lastSold")} />,
        accessorFn: (r) => r.last_sold_date ?? "",
        cell: ({ row }) => (
          <span className="font-mono text-xs text-muted-foreground">
            {row.original.last_sold_date ?? t("stockHealth.never")}
          </span>
        ),
      },
    ],
    [t, displayFactorPct, role],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 is not React-Compiler-safe; opted out above
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId: (r) => r.product_id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  return (
    <section aria-label={t("stockHealth.title")}>
      <Card className="gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 p-4">
          <h2 className="text-lg font-semibold">{t("stockHealth.title")}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              aria-label={t("stockHealth.title")}
              value={view}
              onValueChange={(v) => setView(v as "low" | "dead")}
              options={[
                { value: "low", label: t("stockHealth.lowTab") },
                { value: "dead", label: t("stockHealth.deadTab") },
              ]}
              className="w-auto min-w-44 rounded-xl"
            />
            <PrintReceiptBtn
              disabled={!report}
              onClick={() => report && onPrint({ section: "stock", periodLabel, scopeLabel, report })}
            />
          </div>
        </div>
        {report && (
          <dl className="grid grid-cols-2 gap-3 border-b border-border/60 p-4 sm:grid-cols-4">
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("stockHealth.outOfStock")}</dt>
              <dd className="font-mono text-lg font-semibold text-destructive tabular-nums">
                {report.out_of_stock_count}
              </dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("stockHealth.lowStock")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">{report.low_stock_count}</dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("stockHealth.deadStock")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">{report.dead_stock_count}</dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("stockHealth.deadValue")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">
                {report.dead_stock_value !== null
                  ? formatMoney(scaleDisplayInt(report.dead_stock_value, displayFactorPct, role))
                  : "—"}
              </dd>
            </div>
          </dl>
        )}
        <div className="overflow-x-auto">
          <Table aria-label={t("stockHealth.title")}>
            <TableHeader className="bg-muted/40">
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((h) => (
                    <TableHead key={h.id} className="px-4 py-2">
                      {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-20 text-center text-muted-foreground">
                    {t("empty")}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="px-4 py-2.5">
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

export function CashVarianceSection({
  period,
  deviceId,
  periodLabel,
  scopeLabel,
  onPrint,
  displayFactorPct = 100,
  role,
}: {
  period: Period;
  deviceId: string | null;
  periodLabel: string;
  scopeLabel: string;
  onPrint: (payload: ReportPrintPayload) => void;
  displayFactorPct?: number;
  role?: string | null;
}) {
  "use no memo";
  const { t } = useTranslation("reports");
  const query = useReportCashVariance(period, deviceId);
  const report = query.data;
  const rows = report?.sessions ?? EMPTY_CASH;
  const [sorting, setSorting] = useState<SortingState>([]);

  const columns = useMemo<ColumnDef<CashVarianceRow>[]>(
    () => [
      {
        id: "business_date",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("cashReport.date")} />,
        accessorFn: (r) => r.business_date,
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.business_date}</span>,
      },
      {
        id: "device_code",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("cashReport.counter")} />,
        accessorFn: (r) => r.device_code,
        cell: ({ row }) => <span className="font-mono">{row.original.device_code}</span>,
      },
      {
        id: "opened_by_name",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("cashReport.staff")} />,
        accessorFn: (r) => r.opened_by_name,
      },
      {
        id: "pay_in",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("cashReport.payIn")} className="justify-end" />
        ),
        accessorFn: (r) => scaleDisplayInt(r.pay_in, displayFactorPct, role),
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">
            {formatMoney(scaleDisplayInt(row.original.pay_in, displayFactorPct, role))}
          </span>
        ),
      },
      {
        id: "pay_out",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("cashReport.payOut")} className="justify-end" />
        ),
        accessorFn: (r) => scaleDisplayInt(r.pay_out, displayFactorPct, role),
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">
            {formatMoney(scaleDisplayInt(row.original.pay_out, displayFactorPct, role))}
          </span>
        ),
      },
      {
        id: "no_sale_count",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("cashReport.noSale")} className="justify-end" />
        ),
        accessorFn: (r) => r.no_sale_count,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.no_sale_count}</span>
        ),
      },
      {
        id: "variance",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("cashReport.variance")} className="justify-end" />
        ),
        accessorFn: (r) => scaleDisplayInt(r.variance, displayFactorPct, role),
        cell: ({ row }) => {
          const variance = scaleDisplayInt(row.original.variance, displayFactorPct, role);
          return (
            <span
              className={cn(
                "block text-right font-mono font-semibold tabular-nums",
                variance < 0 && "text-destructive",
                variance > 0 && "text-amber-600 dark:text-amber-400",
              )}
            >
              {formatMoney(variance)}
            </span>
          );
        },
      },
    ],
    [t, displayFactorPct, role],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 is not React-Compiler-safe; opted out above
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getRowId: (r) => r.session_id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  return (
    <section aria-label={t("cashReport.title")}>
      <Card className="gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 p-4">
          <h2 className="text-lg font-semibold">{t("cashReport.title")}</h2>
          <PrintReceiptBtn
            disabled={!report}
            onClick={() => report && onPrint({ section: "cash_variance", periodLabel, scopeLabel, report })}
          />
        </div>
        {report && (
          <dl className="grid grid-cols-2 gap-3 border-b border-border/60 p-4 sm:grid-cols-4">
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("cashReport.shifts")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">
                {report.session_count} ({report.short_count} / {report.over_count})
              </dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("cashReport.netVariance")}</dt>
              <dd
                className={cn(
                  "font-mono text-lg font-semibold tabular-nums",
                  scaleDisplayInt(report.total_variance, displayFactorPct, role) < 0 && "text-destructive",
                )}
              >
                {formatMoney(scaleDisplayInt(report.total_variance, displayFactorPct, role))}
              </dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("cashReport.totalPayInOut")}</dt>
              <dd className="font-mono text-sm font-semibold tabular-nums">
                {formatMoney(scaleDisplayInt(report.total_pay_in, displayFactorPct, role))} /{" "}
                {formatMoney(scaleDisplayInt(report.total_pay_out, displayFactorPct, role))}
              </dd>
            </div>
            <div className="rounded-lg border border-border/60 bg-background/40 p-3">
              <dt className="text-xs text-muted-foreground">{t("cashReport.noSale")}</dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">{report.no_sale_count}</dd>
            </div>
          </dl>
        )}
        <div className="overflow-x-auto">
          <Table aria-label={t("cashReport.title")}>
            <TableHeader className="bg-muted/40">
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((h) => (
                    <TableHead key={h.id} className="px-4 py-2">
                      {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-20 text-center text-muted-foreground">
                    {t("empty")}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="px-4 py-2.5">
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
