// Customer back office (doc §3.8, CUSTOMER_VIEW): the list (search by phone or name; sort by spend, visits,
// last visit or name), the profile (totals, average basket, top products and categories, name and note),
// purchase history with receipt drill-down, PDPA erasure, and analytics for any §5 period — all in one page.
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { Eraser, MoreVertical, Save, Search } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Can } from "@/components/auth/Can";
import { TopCustomersBar } from "@/components/charts/TopCustomersBar";
import { SelectField } from "@/components/common/SelectField";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { DataTablePagination } from "@/components/data-table/DataTablePagination";
import { DataTableViewOptions } from "@/components/data-table/DataTableViewOptions";
import { ExportMenuItem } from "@/components/export/ExportButton";
import { PeriodPicker, periodFor } from "@/components/period/PeriodPicker";
import { ReceiptDialog } from "@/components/receipt/ReceiptDialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type { CustomerProfile, CustomerRow, CustomerSort, Granularity, Period, TopItem } from "@/db/bindings";
import { CommandError } from "@/db/client";
import {
  useBusinessToday,
  useCustomerAnalytics,
  useCustomerHistory,
  useCustomerList,
  useCustomerProfile,
  useCustomerReceipt,
  useEraseCustomer,
  useUpdateCustomer,
} from "@/db/hooks";
import { translateError } from "@/i18n";
import { formatMoney } from "@/lib/money";

const SORTS: CustomerSort[] = ["spend", "visits", "last_visit", "name"];
const EMPTY_CUSTOMERS: CustomerRow[] = [];

/** `7500` bp → `75.0%`. */
export function formatBp(bp: number): string {
  return `${Math.trunc(bp / 100)}.${Math.trunc((bp % 100) / 10)}%`;
}

function ErrorText({ error }: { error: unknown }) {
  const { i18n } = useTranslation();
  if (!(error instanceof CommandError)) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {translateError(i18n.t, error.error)}
    </p>
  );
}

function Receipt({
  customerId,
  orderId,
  onClose,
}: {
  customerId: string;
  orderId: string;
  onClose: () => void;
}) {
  const receipt = useCustomerReceipt(customerId, orderId);
  return <ReceiptDialog receipt={receipt.data} error={receipt.error} onClose={onClose} />;
}

function History({ customerId }: { customerId: string }) {
  const { t } = useTranslation(["customers", "common"]);
  const pages = useCustomerHistory(customerId);
  const rows = useMemo(() => pages.data?.pages.flatMap((p) => p.rows) ?? [], [pages.data]);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="flex flex-col gap-2" aria-label={t("history.title")}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t("history.title")}
      </h3>
      <div className="overflow-hidden rounded-lg border border-border/60 bg-background/50">
        <Table role="grid" aria-label={t("history.title")} className="w-full table-fixed">
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="w-24 px-3 py-2 text-xs">{t("history.date")}</TableHead>
              <TableHead className="px-3 py-2 text-xs">{t("history.receipt")}</TableHead>
              <TableHead className="w-16 px-3 py-2 text-right text-xs">{t("history.items")}</TableHead>
              <TableHead className="w-28 px-3 py-2 text-right text-xs">{t("history.total")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pages.isLoading ? (
              Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={4} className="px-3 py-2.5">
                    <Skeleton className="h-4 w-full" />
                  </TableCell>
                </TableRow>
              ))
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {t("history.empty")}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow
                  key={r.id}
                  tabIndex={0}
                  className="cursor-pointer hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
                  onClick={() => setOpen(r.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setOpen(r.id);
                    }
                  }}
                >
                  <TableCell className="px-3 py-2.5 font-mono text-xs text-muted-foreground whitespace-nowrap">
                    {r.business_date}
                  </TableCell>
                  <TableCell className="truncate px-3 py-2.5 font-mono text-xs font-medium">
                    {r.receipt_no}
                  </TableCell>
                  <TableCell className="px-3 py-2.5 text-right font-mono text-xs tabular-nums">
                    {r.item_count}
                  </TableCell>
                  <TableCell className="px-3 py-2.5 text-right font-mono text-xs font-medium tabular-nums whitespace-nowrap">
                    {formatMoney(r.grand_total)}
                    {r.status === "voided" && (
                      <span className="ml-1 text-destructive">· {t("history.voided")}</span>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      {pages.hasNextPage && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-center"
          disabled={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t("common:actions.more")}
        </Button>
      )}
      {open && <Receipt customerId={customerId} orderId={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function TopList({ title, items, none }: { title: string; items: TopItem[]; none: string }) {
  const { t } = useTranslation("customers");
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/60 bg-background/50 p-3.5">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("profile.nothingYet")}</p>
      ) : (
        <ul className="divide-y divide-border/50 text-sm">
          {items.map((i) => (
            <li key={i.id ?? "none"} className="flex items-center gap-2 py-1.5 first:pt-0 last:pb-0">
              <span className="min-w-0 flex-1 truncate">{i.name ?? none}</span>
              <span className="font-mono text-xs text-muted-foreground">×{i.qty}</span>
              <span className="w-24 text-right font-mono font-medium tabular-nums">{formatMoney(i.net)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EditForm({ profile }: { profile: CustomerProfile }) {
  const { t } = useTranslation(["customers", "common"]);
  const update = useUpdateCustomer();
  const [name, setName] = useState(profile.customer.display_name ?? "");
  const [note, setNote] = useState(profile.note ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(
      { id: profile.customer.id, input: { display_name: name, note } },
      { onSuccess: () => toast.success(t("profile.saved")) },
    );
  };
  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-lg border border-border/60 bg-background/50 p-4"
      aria-label={t("profile.edit")}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cust-name">{t("profile.name")}</Label>
        <Input
          id="cust-name"
          className="h-10 text-base"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cust-note">{t("profile.note")}</Label>
        <Textarea
          id="cust-note"
          className="min-h-20 bg-background p-3 text-sm md:text-sm"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <ErrorText error={update.error} />
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={update.isPending} className="gap-1.5">
          <Save className="size-4" aria-hidden />
          {t("common:actions.save")}
        </Button>
      </div>
    </form>
  );
}

function EraseButton({ id, onErased }: { id: string; onErased: () => void }) {
  const { t } = useTranslation(["customers", "common"]);
  const erase = useEraseCustomer();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="destructive"
        className="gap-1.5"
        onClick={() => setConfirm(true)}
      >
        <Eraser className="size-4" aria-hidden />
        {t("erase.action")}
      </Button>
      {confirm && (
        <Dialog open onOpenChange={(o) => !o && !erase.isPending && setConfirm(false)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{t("erase.title")}</DialogTitle>
              <DialogDescription>{t("erase.explain")}</DialogDescription>
            </DialogHeader>
            <ErrorText error={erase.error} />
            <DialogFooter className="gap-2">
              <Button
                type="button"
                size="pos"
                variant="outline"
                disabled={erase.isPending}
                onClick={() => setConfirm(false)}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="button"
                size="pos"
                variant="destructive"
                disabled={erase.isPending}
                onClick={() =>
                  erase.mutate(id, {
                    onSuccess: () => {
                      toast.success(t("erase.done"));
                      setConfirm(false);
                      onErased();
                    },
                  })
                }
              >
                {t("erase.confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function Profile({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation(["customers", "common"]);
  const profile = useCustomerProfile(id);
  const p = profile.data;
  return (
    <section className="flex flex-col gap-5 p-6" aria-label={t("profile.title")}>
      <ErrorText error={profile.error} />
      {p && (
        <>
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-3">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-lg font-semibold">{p.customer.display_name ?? t("unnamed")}</h2>
              <p className="font-mono text-sm text-muted-foreground">
                {p.customer.phone_display ?? t("erased")}
              </p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={onClose}>
              {t("common:actions.close")}
            </Button>
          </header>

          <div className="flex flex-col gap-3">
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3.5">
                <dt className="text-xs text-muted-foreground">{t("columns.visits")}</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                  {p.customer.visit_count}
                </dd>
              </div>
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3.5">
                <dt className="text-xs text-muted-foreground">{t("columns.spend")}</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                  {formatMoney(p.customer.total_spend)}
                </dd>
              </div>
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3.5">
                <dt className="text-xs text-muted-foreground">{t("columns.avg")}</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                  {formatMoney(p.customer.avg_basket)}
                </dd>
              </div>
            </dl>
            <dl className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3.5">
                <dt className="text-xs text-muted-foreground">{t("profile.firstVisit")}</dt>
                <dd className="mt-0.5 font-mono text-sm font-medium">{p.customer.first_visit_date ?? "—"}</dd>
              </div>
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3.5">
                <dt className="text-xs text-muted-foreground">{t("columns.lastVisit")}</dt>
                <dd className="mt-0.5 font-mono text-sm font-medium">{p.customer.last_visit_date ?? "—"}</dd>
              </div>
            </dl>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <TopList title={t("profile.topProducts")} items={p.top_products} none={t("profile.quickSales")} />
            <TopList
              title={t("profile.topCategories")}
              items={p.top_categories}
              none={t("profile.uncategorised")}
            />
          </div>

          {p.erased_at === null ? (
            <EditForm key={`${p.customer.display_name}|${p.note}`} profile={p} />
          ) : (
            <p className="rounded-lg border border-border/60 bg-muted/40 p-3 text-sm text-muted-foreground">
              {t("erasedNote")}
            </p>
          )}

          <History customerId={p.customer.id} />

          {p.erased_at === null && (
            <div className="flex justify-end border-t border-border/60 pt-3">
              <EraseButton id={p.customer.id} onErased={onClose} />
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CustomerList({ onOpen }: { onOpen: (id: string) => void }) {
  "use no memo";
  const { t } = useTranslation(["customers", "common"]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<CustomerSort>("spend");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const list = useCustomerList(search, sort);
  const rows = list.data?.rows ?? EMPTY_CUSTOMERS;
  const columns = useMemo<ColumnDef<CustomerRow>[]>(
    () => [
      {
        id: "name",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("columns.name")} />,
        accessorFn: (r) => r.display_name ?? t("unnamed"),
        cell: ({ row }) => <span className="font-medium">{row.original.display_name ?? t("unnamed")}</span>,
      },
      {
        id: "phone",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("columns.phone")} />,
        accessorFn: (r) => r.phone_display ?? "",
        cell: ({ row }) => (
          <span className="font-mono text-sm text-muted-foreground">{row.original.phone_display ?? "—"}</span>
        ),
      },
      {
        id: "visits",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("columns.visits")} className="justify-end" />
        ),
        accessorFn: (r) => r.visit_count,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">{row.original.visit_count}</span>
        ),
      },
      {
        id: "spend",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("columns.spend")} className="justify-end" />
        ),
        accessorFn: (r) => r.total_spend,
        cell: ({ row }) => (
          <span className="block text-right font-mono font-medium tabular-nums">
            {formatMoney(row.original.total_spend)}
          </span>
        ),
      },
      {
        id: "avg",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("columns.avg")} className="justify-end" />
        ),
        accessorFn: (r) => r.avg_basket,
        cell: ({ row }) => (
          <span className="block text-right font-mono tabular-nums">
            {formatMoney(row.original.avg_basket)}
          </span>
        ),
      },
      {
        id: "last",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("columns.lastVisit")} />,
        accessorFn: (r) => r.last_visit_date ?? "",
        cell: ({ row }) => (
          <span className="font-mono text-sm text-muted-foreground">
            {row.original.last_visit_date ?? "—"}
          </span>
        ),
      },
    ],
    [t],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 is not React-Compiler-safe; opted out above
  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, columnVisibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    getRowId: (r) => r.id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 20 } },
  });

  return (
    <Card className="gap-0 overflow-hidden py-0 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 p-4">
        <div className="relative min-w-64 flex-1 sm:max-w-sm">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Label htmlFor="cust-search" className="sr-only">
            {t("search")}
          </Label>
          <Input
            id="cust-search"
            type="search"
            placeholder={t("search")}
            className="h-12 rounded-xl pl-9 text-base"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            aria-label={t("sortBy")}
            value={sort}
            onValueChange={(v) => setSort(v as CustomerSort)}
            options={SORTS.map((s) => ({ value: s, label: t(`sorts.${s}`) }))}
            className="w-auto min-w-44 rounded-xl"
          />
          <DataTableViewOptions
            table={table}
            labels={{
              name: t("columns.name"),
              phone: t("columns.phone"),
              visits: t("columns.visits"),
              spend: t("columns.spend"),
              avg: t("columns.avg"),
              last: t("columns.lastVisit"),
            }}
          />
        </div>
      </div>

      <ErrorText error={list.error} />
      {list.data?.truncated && <p className="px-4 pt-2 text-xs text-muted-foreground">{t("truncated")}</p>}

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
            {list.isLoading ? (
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
                  onClick={() => onOpen(row.original.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpen(row.original.id);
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
  );
}

function Analytics({ today }: { today: string }) {
  const { t } = useTranslation(["customers", "common"]);
  const [period, setPeriod] = useState<Period>(() => periodFor("month", today));
  const [granularity, setGranularity] = useState<Granularity>("week");
  const a = useCustomerAnalytics(period, granularity);
  const data = a.data;
  return (
    <section
      className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5 shadow-sm"
      aria-label={t("analytics.title")}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-xl font-semibold tracking-tight">{t("analytics.title")}</h2>
          {data && (
            <p className="text-sm text-muted-foreground">
              {t("analytics.attached", {
                share: formatBp(data.attached_bp),
                orders: data.customer_orders,
                sales: data.sales_count,
              })}
            </p>
          )}
        </div>
        <PeriodPicker value={period} onChange={setPeriod} today={today} variant="select" />
      </div>

      <ErrorText error={a.error} />
      {data && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-background/40 p-4">
            <TopCustomersBar
              customers={data.top.map((c) => ({
                id: c.customer_id,
                label: c.display_name ?? c.phone_display ?? t("erased"),
                visits: c.visits,
                spend: c.spend,
              }))}
            />
            {data.top.length > 0 && (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 font-medium">{t("columns.name")}</th>
                    <th className="text-right font-medium">{t("columns.visits")}</th>
                    <th className="text-right font-medium">{t("columns.spend")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {data.top.map((c) => (
                    <tr key={c.customer_id} className="h-9">
                      <td>{c.display_name ?? c.phone_display ?? t("erased")}</td>
                      <td className="text-right font-mono tabular-nums">{c.visits}</td>
                      <td className="text-right font-mono tabular-nums">{formatMoney(c.spend)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-background/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold">{t("analytics.newVsReturning")}</h3>
              <SelectField
                aria-label={t("analytics.newVsReturning")}
                value={granularity}
                onValueChange={(v) => setGranularity(v as Granularity)}
                options={(["week", "month"] as const).map((g) => ({
                  value: g,
                  label: t(`analytics.by.${g}`),
                }))}
                className="h-9 w-auto min-w-32 rounded-xl"
              />
            </div>
            {data.trend.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("empty")}</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border/60 text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 font-medium">{t(`analytics.bucket.${granularity}`)}</th>
                    <th className="text-right font-medium">{t("analytics.new")}</th>
                    <th className="text-right font-medium">{t("analytics.returning")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {data.trend.map((b) => (
                    <tr key={b.bucket} className="h-9">
                      <td className="font-mono text-xs">{b.bucket}</td>
                      <td className="text-right font-mono tabular-nums">{b.new_customers}</td>
                      <td className="text-right font-mono tabular-nums">{b.returning_customers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export function CustomersScreen() {
  const { t } = useTranslation(["customers", "common"]);
  const [open, setOpen] = useState<string | null>(null);
  const today = useBusinessToday();
  return (
    <section className="flex flex-col gap-6">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Can perm="DATA_EXPORT">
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
              <ExportMenuItem kind="customers" period={{ kind: "all_time" }} />
            </DropdownMenuContent>
          </DropdownMenu>
        </Can>
      </header>

      <CustomerList onOpen={setOpen} />

      <Sheet open={open !== null} onOpenChange={(isOpen) => !isOpen && setOpen(null)}>
        <SheetContent
          showCloseButton={false}
          className="w-full gap-0 overflow-x-hidden overflow-y-auto p-0 sm:max-w-2xl"
        >
          <SheetTitle className="sr-only">{t("profile.title")}</SheetTitle>
          <SheetDescription className="sr-only">{t("profile.title")}</SheetDescription>
          {open && <Profile key={open} id={open} onClose={() => setOpen(null)} />}
        </SheetContent>
      </Sheet>

      {today.data && <Analytics today={today.data} />}
    </section>
  );
}
