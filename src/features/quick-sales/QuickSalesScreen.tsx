// Quick-sale review (doc §3.2, `QUICK_SALE_PROMOTE`): every quick-sale key, most sold first, with its prices
// and dates. Open one to see its median price, which counters sell it and how it was spelled; then promote
// it to a real product (optionally with a shelf count, in a received batch) or ignore it.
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
import { Ban, MoreVertical, PackagePlus, RefreshCw, Search, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { SelectField } from "@/components/common/SelectField";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { DataTablePagination } from "@/components/data-table/DataTablePagination";
import { DataTableViewOptions } from "@/components/data-table/DataTableViewOptions";
import { Badge } from "@/components/ui/badge";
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
import type { QuickSaleRow, QuickSaleStatus } from "@/db/bindings";
import { CommandError } from "@/db/client";
import {
  useCategories,
  useIgnoreQuickSale,
  usePromoteQuickSale,
  useQuickSaleDetail,
  useQuickSaleReview,
} from "@/db/hooks";
import { translateError } from "@/i18n";
import { formatMoney, parseMajor, toMajorInput } from "@/lib/money";
import { cn } from "@/lib/utils";

const FIELD = "h-12 text-base";
const EMPTY_QUICK_SALES: QuickSaleRow[] = [];
const FILTERS: (QuickSaleStatus | null)[] = ["new", null, "promoted", "ignored"];
const toFilterKey = (f: QuickSaleStatus | null) => f ?? "all";
const fromFilterKey = (k: string): QuickSaleStatus | null => (k === "all" ? null : (k as QuickSaleStatus));

function Detail({ row, onDone }: { row: QuickSaleRow; onDone: () => void }) {
  const { t, i18n } = useTranslation(["quickSales", "common"]);
  const detail = useQuickSaleDetail(row.custom_key);
  const categories = useCategories();
  const promote = usePromoteQuickSale();
  const ignore = useIgnoreQuickSale();
  const [name, setName] = useState(row.display_name);
  const [price, setPrice] = useState(toMajorInput(row.last_price));
  const [cost, setCost] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [barcode, setBarcode] = useState(true);
  const [shelf, setShelf] = useState("");

  const priceN = parseMajor(price);
  const costN = parseMajor(cost);
  const shelfN =
    shelf.trim() === "" ? null : /^\d{1,7}$/.test(shelf.trim()) ? Number.parseInt(shelf.trim(), 10) : -1;
  const valid = name.trim() !== "" && priceN !== null && costN !== null && shelfN !== -1;
  const error = [promote.error, ignore.error].find((e) => e instanceof CommandError);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || priceN === null || costN === null) return;
    promote.mutate(
      {
        custom_key: row.custom_key,
        name: name.trim(),
        price: priceN,
        default_cost: costN,
        category_id: categoryId || null,
        generate_barcode: barcode,
        shelf_qty: shelfN,
        batch_id: null,
      },
      {
        onSuccess: (r) => {
          toast.success(t("promoted", { name: r.product.name }));
          onDone();
        },
      },
    );
  };

  return (
    <section
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-sm"
      aria-label={row.display_name}
    >
      <header className="flex items-start justify-between gap-2 border-b border-border/60 pb-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold">{row.display_name}</h2>
          <Badge variant={row.status === "new" ? "outline" : "secondary"} className="mt-1">
            {t(`status.${row.status}`)}
          </Badge>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-9 rounded-lg"
          aria-label={t("common:actions.close")}
          onClick={onDone}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </header>

      {detail.data && (
        <dl className="grid grid-cols-1 gap-2 rounded-lg border border-border/60 bg-background/50 p-3.5 text-sm">
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{t("detail.median")}</dt>
            <dd className="font-mono font-semibold tabular-nums">{formatMoney(detail.data.median_price)}</dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{t("detail.counters")}</dt>
            <dd className="text-right font-mono text-xs">
              {detail.data.counters
                .map((c) => t("detail.counter", { code: c.device_code, count: c.times_sold }))
                .join(", ")}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5 pt-1 border-t border-border/40">
            <dt className="text-xs text-muted-foreground">{t("detail.spellings")}</dt>
            <dd className="text-xs">{detail.data.spellings.join(" / ")}</dd>
          </div>
        </dl>
      )}

      {row.status === "promoted" ? (
        <p className="rounded-lg border border-border/60 bg-muted/40 p-3 text-sm text-muted-foreground">
          {t("alreadyPromoted")}
        </p>
      ) : (
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" aria-label={t("promote.title")}>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="qs-name">{t("promote.name")}</Label>
            <Input
              id="qs-name"
              className={FIELD}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="qs-price">{t("promote.price")}</Label>
            <Input
              id="qs-price"
              className={`${FIELD} font-mono`}
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="qs-cost">{t("promote.cost")}</Label>
            <Input
              id="qs-cost"
              className={`${FIELD} font-mono`}
              inputMode="decimal"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="qs-category">{t("promote.category")}</Label>
            <SelectField
              id="qs-category"
              value={categoryId}
              onValueChange={setCategoryId}
              options={[
                { value: "", label: t("promote.noCategory") },
                ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </div>
          <label className="flex min-h-12 items-center gap-3 self-end text-sm">
            <Checkbox className="size-5" checked={barcode} onCheckedChange={(v) => setBarcode(v === true)} />
            {t("promote.barcode")}
          </label>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="qs-shelf">{t("promote.shelf")}</Label>
            <Input
              id="qs-shelf"
              className={`${FIELD} font-mono`}
              inputMode="numeric"
              value={shelf}
              onChange={(e) => setShelf(e.target.value)}
              aria-invalid={shelfN === -1}
            />
          </div>
          {error instanceof CommandError && (
            <p role="alert" className="text-sm text-destructive sm:col-span-2">
              {translateError(i18n.t, error.error)}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1 sm:col-span-2">
            <Button type="submit" size="pos" className="flex-1" disabled={!valid || promote.isPending}>
              <PackagePlus aria-hidden />
              {t("promote.submit")}
            </Button>
            {row.status === "new" && (
              <Button
                type="button"
                size="pos"
                variant="outline"
                disabled={ignore.isPending}
                onClick={() =>
                  ignore.mutate(row.custom_key, {
                    onSuccess: () => {
                      toast.success(t("ignore"));
                      onDone();
                    },
                  })
                }
              >
                <Ban aria-hidden />
                {t("ignore")}
              </Button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

export function QuickSalesScreen() {
  "use no memo";
  const { t } = useTranslation(["quickSales", "common"]);
  const [show, setShow] = useState<QuickSaleStatus | null>("new");
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const review = useQuickSaleReview(show);
  const [open, setOpen] = useState<QuickSaleRow | null>(null);
  const rows = review.data ?? EMPTY_QUICK_SALES;

  const totals = useMemo(() => {
    let sales = 0;
    let units = 0;
    let revenue = 0;
    for (const r of rows) {
      sales += r.times_sold;
      units += r.units_sold;
      revenue += r.revenue_net;
    }
    return { items: rows.length, sales, units, revenue };
  }, [rows]);

  const columns = useMemo<ColumnDef<QuickSaleRow>[]>(
    () => [
      {
        id: "name",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("columns.name")} />,
        accessorFn: (r) => r.display_name,
        cell: ({ row }) => (
          <button
            type="button"
            className="text-left font-medium underline-offset-4 hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(row.original);
            }}
          >
            {row.original.display_name}
          </button>
        ),
      },
      {
        id: "times",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("columns.times")} className="justify-end" />
        ),
        accessorFn: (r) => r.times_sold,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.times_sold}</span>
        ),
      },
      {
        id: "units",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("columns.units")} className="justify-end" />
        ),
        accessorFn: (r) => r.units_sold,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.units_sold}</span>
        ),
      },
      {
        id: "revenue",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("columns.revenue")} className="justify-end" />
        ),
        accessorFn: (r) => r.revenue_net,
        cell: ({ row }) => (
          <span className="block text-right font-mono font-medium tabular-nums">
            {formatMoney(row.original.revenue_net)}
          </span>
        ),
      },
      {
        id: "prices",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("columns.prices")} className="justify-end" />
        ),
        accessorFn: (r) => r.max_price,
        cell: ({ row }) => (
          <span className="block text-right font-mono text-sm whitespace-nowrap tabular-nums">
            {formatMoney(row.original.min_price)}–{formatMoney(row.original.max_price)}
          </span>
        ),
      },
      {
        id: "last",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("columns.last")} />,
        accessorFn: (r) => r.last_sold_at,
        cell: ({ row }) => (
          <span className="font-mono text-sm text-muted-foreground">
            {new Date(row.original.last_sold_at).toLocaleDateString()}
          </span>
        ),
      },
      {
        id: "status",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("columns.status")} />,
        accessorFn: (r) => r.status,
        cell: ({ row }) => (
          <Badge variant={row.original.status === "new" ? "outline" : "secondary"}>
            {t(`status.${row.original.status}`)}
          </Badge>
        ),
      },
    ],
    [t],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 is not React-Compiler-safe; opted out above
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, columnVisibility, globalFilter: search },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setSearch,
    globalFilterFn: (row, _colId, filterValue) => {
      const q = String(filterValue ?? "")
        .trim()
        .toLowerCase();
      if (!q) return true;
      return (
        row.original.display_name.toLowerCase().includes(q) ||
        row.original.custom_key.toLowerCase().includes(q)
      );
    },
    getRowId: (r) => r.custom_key,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 20 } },
  });

  const changeFilter = (next: QuickSaleStatus | null) => {
    setShow(next);
    setOpen(null);
  };

  return (
    <section className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("hint")}</p>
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
            <DropdownMenuItem className="min-h-11" onSelect={() => void review.refetch()}>
              <RefreshCw aria-hidden />
              {t("refresh")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {FILTERS.map((f) => (
              <DropdownMenuItem key={toFilterKey(f)} className="min-h-11" onSelect={() => changeFilter(f)}>
                {t(`filters.${toFilterKey(f)}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 shadow-sm">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("summary.items")}
          </dt>
          <dd className="font-mono text-2xl font-semibold tabular-nums">{totals.items}</dd>
        </div>
        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 shadow-sm">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("summary.sales")}
          </dt>
          <dd className="font-mono text-2xl font-semibold tabular-nums">{totals.sales}</dd>
        </div>
        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 shadow-sm">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("summary.units")}
          </dt>
          <dd className="font-mono text-2xl font-semibold tabular-nums">{totals.units}</dd>
        </div>
        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 shadow-sm">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("summary.revenue")}
          </dt>
          <dd className="font-mono text-2xl font-semibold tabular-nums">{formatMoney(totals.revenue)}</dd>
        </div>
      </dl>

      <div className={cn("grid gap-5 items-start", open && "xl:grid-cols-[1fr_28rem]")}>
        <Card className="gap-0 overflow-hidden py-0 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 p-4">
            <div className="relative min-w-64 flex-1 sm:max-w-sm">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Label htmlFor="qs-search" className="sr-only">
                {t("searchPlaceholder")}
              </Label>
              <Input
                id="qs-search"
                type="search"
                placeholder={t("searchPlaceholder")}
                className="h-12 rounded-xl pl-9 text-base"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SelectField
                aria-label={t("filter")}
                value={toFilterKey(show)}
                onValueChange={(v) => changeFilter(fromFilterKey(v))}
                options={FILTERS.map((f) => ({
                  value: toFilterKey(f),
                  label: t(`filters.${toFilterKey(f)}`),
                }))}
                className="w-auto min-w-44 rounded-xl"
              />
              <DataTableViewOptions
                table={table}
                labels={{
                  name: t("columns.name"),
                  times: t("columns.times"),
                  units: t("columns.units"),
                  revenue: t("columns.revenue"),
                  prices: t("columns.prices"),
                  last: t("columns.last"),
                  status: t("columns.status"),
                }}
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <Table aria-label={t("title")}>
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
                {review.isLoading ? (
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
                    <TableCell colSpan={columns.length} className="h-28 text-center text-muted-foreground">
                      {t("empty")}
                    </TableCell>
                  </TableRow>
                ) : (
                  table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      tabIndex={0}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => setOpen(row.original)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setOpen(row.original);
                        }
                      }}
                    >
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

        {open && <Detail key={open.custom_key} row={open} onDone={() => setOpen(null)} />}
      </div>
    </section>
  );
}
