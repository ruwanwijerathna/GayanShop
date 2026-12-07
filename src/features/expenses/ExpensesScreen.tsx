// Expenses (doc §5.1, EXPENSE_MANAGE): the shop's running costs for any §5 period, with a summary strip, a
// search and category filter, a sortable table, entry and edit, delete, and the categories. Expenses come off
// Net Profit in Reports (Profit & Loss). Stock bought for sale is never an expense: it goes in at its cost
// through Products & Stock. Paying one from the drawer moves cash, which is the Owner's alone (like Cash).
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
import { MoreVertical, Pencil, Plus, Search, Tags, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useSession } from "@/app/session";
import { Can } from "@/components/auth/Can";
import { DatePickerField } from "@/components/common/DatePicker";
import { SelectField } from "@/components/common/SelectField";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { DataTablePagination } from "@/components/data-table/DataTablePagination";
import { DataTableViewOptions } from "@/components/data-table/DataTableViewOptions";
import { ExportMenuItem } from "@/components/export/ExportButton";
import { PeriodPicker, periodFor } from "@/components/period/PeriodPicker";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ExpenseCategory, ExpenseList, ExpenseRow, PaymentMethod, Period } from "@/db/bindings";
import { CommandError } from "@/db/client";
import {
  useBusinessToday,
  useCurrentCashSession,
  useDeleteExpense,
  useExpenseCategories,
  useExpenseList,
  useRecordExpense,
  useSaveExpenseCategory,
  useUpdateExpense,
} from "@/db/hooks";
import { translateError } from "@/i18n";
import { formatMoney, parseMajor, toMajorInput } from "@/lib/money";
import { isOwnerTier } from "@/lib/permissions";

const FIELD = "h-12 text-base";
const METHODS: PaymentMethod[] = ["cash", "card", "bank_transfer", "qr", "other"];
/** Stable empty rows for the table: a fresh `[]` each render would re-render it without end. */
const EMPTY_EXPENSES: ExpenseRow[] = [];

function ErrorText({ error }: { error: unknown }) {
  const { i18n } = useTranslation();
  if (!(error instanceof CommandError)) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {translateError(i18n.t, error.error)}
    </p>
  );
}

/** "Payee · note", whichever are there. */
function describe(r: ExpenseRow): string {
  return [r.payee, r.note].filter((s): s is string => Boolean(s)).join(" · ");
}

function ExpenseDialog({
  categories,
  today,
  editing,
  onClose,
}: {
  categories: ExpenseCategory[];
  today: string;
  editing: ExpenseRow | null;
  onClose: () => void;
}) {
  const { t } = useTranslation(["expenses", "common"]);
  const { session } = useSession();
  const owner = isOwnerTier(session);
  const cash = useCurrentCashSession();
  const record = useRecordExpense();
  const update = useUpdateExpense();
  const active = categories.filter((c) => c.is_active || c.id === editing?.category_id);
  const [categoryId, setCategoryId] = useState(editing?.category_id ?? active[0]?.id ?? "");
  const [amount, setAmount] = useState(editing ? toMajorInput(editing.amount) : "");
  const [date, setDate] = useState(editing?.business_date ?? today);
  const [method, setMethod] = useState<PaymentMethod>(
    (editing?.payment_method as PaymentMethod | undefined) ?? "cash",
  );
  const [drawer, setDrawer] = useState(false);
  const [payee, setPayee] = useState(editing?.payee ?? "");
  const [note, setNote] = useState(editing?.note ?? "");
  const locked = editing?.paid_from_drawer ?? false;
  const amountN = parseMajor(amount);
  const sessionOpen = cash.data !== null && cash.data !== undefined;
  const valid = categoryId !== "" && amountN !== null && amountN > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const pending = record.isPending || update.isPending;
  const error = editing ? update.error : record.error;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || amountN === null) return;
    const input = {
      category_id: categoryId,
      amount: amountN,
      business_date: drawer ? today : date,
      payment_method: drawer ? ("cash" as const) : method,
      paid_from_drawer: locked || drawer,
      payee,
      note,
    };
    const done = () => {
      toast.success(t(editing ? "saved" : "recorded"));
      onClose();
    };
    if (editing) update.mutate({ id: editing.id, input }, { onSuccess: done });
    else record.mutate({ input, approvalId: null }, { onSuccess: done });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(editing ? "edit" : "add")}</DialogTitle>
          <DialogDescription>{t("notStock")}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={submit}
          className="grid gap-4 sm:grid-cols-2"
          aria-label={t(editing ? "edit" : "add")}
        >
          <div className="flex flex-col gap-2 sm:col-span-2">
            <Label htmlFor="exp-category">{t("fields.category")}</Label>
            <SelectField
              id="exp-category"
              value={categoryId}
              onValueChange={setCategoryId}
              options={active.map((c) => ({ value: c.id, label: c.name }))}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="exp-amount">{t("fields.amount")}</Label>
            <Input
              id="exp-amount"
              className={`${FIELD} font-mono`}
              inputMode="decimal"
              disabled={locked}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="exp-date">{t("fields.date")}</Label>
            <DatePickerField
              id="exp-date"
              className={FIELD}
              max={today}
              disabled={locked || drawer}
              value={drawer ? today : date}
              onChange={setDate}
            />
          </div>
          {!editing && owner && (
            <label className="flex min-h-12 items-center gap-3 rounded-lg border border-border/60 bg-muted/20 px-3 text-sm sm:col-span-2">
              <Checkbox
                className="size-6"
                checked={drawer}
                disabled={!sessionOpen}
                onCheckedChange={(v) => setDrawer(v === true)}
              />
              {sessionOpen ? t("fields.fromDrawer") : t("fields.noSession")}
            </label>
          )}
          {locked && <p className="text-sm text-muted-foreground sm:col-span-2">{t("lockedHint")}</p>}
          <div className="flex flex-col gap-2">
            <Label htmlFor="exp-method">{t("fields.method")}</Label>
            <SelectField
              id="exp-method"
              disabled={drawer || locked}
              value={drawer ? "cash" : method}
              onValueChange={(v) => setMethod(METHODS.find((m) => m === v) ?? method)}
              options={METHODS.map((m) => ({ value: m, label: t(`methods.${m}`) }))}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="exp-payee">{t("fields.payee")}</Label>
            <Input
              id="exp-payee"
              className={FIELD}
              maxLength={200}
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <Label htmlFor="exp-note">{t("fields.note")}</Label>
            <Input
              id="exp-note"
              className={FIELD}
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <ErrorText error={error} />
          </div>
          <DialogFooter className="gap-2 sm:col-span-2">
            <Button type="button" size="pos" variant="outline" disabled={pending} onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" size="pos" disabled={!valid || pending}>
              {t("common:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ expense, onClose }: { expense: ExpenseRow; onClose: () => void }) {
  const { t } = useTranslation(["expenses", "common"]);
  const { session } = useSession();
  const remove = useDeleteExpense();
  // Deleting a drawer-paid expense puts the cash back (a pay-in): the Owner's alone, as Rust enforces.
  const blocked = expense.paid_from_drawer && !isOwnerTier(session);
  return (
    <Dialog open onOpenChange={(o) => !o && !remove.isPending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("delete.title")}</DialogTitle>
          <DialogDescription>
            {blocked
              ? t("delete.ownerOnly")
              : expense.paid_from_drawer
                ? t("delete.drawer")
                : t("delete.plain")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 p-3.5 text-sm">
          <span className="min-w-0 truncate">
            <span className="font-medium">{expense.category_name}</span>
            <span className="text-muted-foreground"> · {expense.business_date}</span>
          </span>
          <span className="font-mono font-semibold tabular-nums">{formatMoney(expense.amount)}</span>
        </div>
        <ErrorText error={remove.error} />
        <DialogFooter className="gap-2">
          <Button type="button" size="pos" variant="outline" disabled={remove.isPending} onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button
            type="button"
            size="pos"
            variant="destructive"
            disabled={blocked || remove.isPending}
            onClick={() =>
              remove.mutate(
                { id: expense.id, approvalId: null },
                {
                  onSuccess: () => {
                    toast.success(t("delete.done"));
                    onClose();
                  },
                },
              )
            }
          >
            <Trash2 aria-hidden />
            {t("delete.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CategoryRow({ category }: { category: ExpenseCategory }) {
  const { t } = useTranslation(["expenses", "common"]);
  const save = useSaveExpenseCategory();
  const [name, setName] = useState(category.name);
  const send = (input: { name: string; is_active: boolean }, done: string) =>
    save.mutate({ id: category.id, input }, { onSuccess: () => toast.success(t(done)) });
  return (
    <li className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={t("categories.name")}
          className={`${FIELD} min-w-40 flex-1`}
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          type="button"
          size="pos"
          variant="outline"
          disabled={save.isPending || name.trim() === "" || name === category.name}
          onClick={() => send({ name, is_active: category.is_active }, "categories.saved")}
        >
          {t("common:actions.save")}
        </Button>
        <Button
          type="button"
          size="pos"
          variant="ghost"
          disabled={save.isPending}
          onClick={() =>
            send(
              { name: category.name, is_active: !category.is_active },
              category.is_active ? "categories.retired" : "categories.restored",
            )
          }
        >
          {category.is_active ? t("categories.retire") : t("categories.restore")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("categories.used", { count: category.used })}
        {!category.is_active && ` · ${t("categories.inactive")}`}
      </p>
      <ErrorText error={save.error} />
    </li>
  );
}

function CategoriesDialog({ categories, onClose }: { categories: ExpenseCategory[]; onClose: () => void }) {
  const { t } = useTranslation(["expenses", "common"]);
  const save = useSaveExpenseCategory();
  const [name, setName] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      { id: null, input: { name, is_active: true } },
      {
        onSuccess: () => {
          toast.success(t("categories.added"));
          setName("");
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("categories.title")}</DialogTitle>
          <DialogDescription>{t("categories.subtitle")}</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col divide-y divide-border/50" aria-label={t("categories.title")}>
          {categories.map((c) => (
            <CategoryRow key={`${c.id}|${c.name}|${c.is_active}`} category={c} />
          ))}
        </ul>
        <form onSubmit={add} className="flex flex-wrap items-end gap-2 border-t border-border/60 pt-4">
          <div className="flex min-w-40 flex-1 flex-col gap-2">
            <Label htmlFor="exp-new-category">{t("categories.add")}</Label>
            <Input
              id="exp-new-category"
              className={FIELD}
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type="submit" size="pos" disabled={save.isPending || name.trim() === ""}>
            <Plus aria-hidden />
            {t("categories.addButton")}
          </Button>
        </form>
        <ErrorText error={save.error} />
        <DialogFooter>
          <Button type="button" size="pos" variant="outline" onClick={onClose}>
            {t("common:actions.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border border-border/60 bg-card p-4 shadow-sm">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="truncate font-mono text-xl font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="truncate text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function Summary({ data }: { data: ExpenseList | undefined }) {
  const { t } = useTranslation("expenses");
  const top = data?.by_category.reduce<ExpenseList["by_category"][number] | null>(
    (best, c) => (best === null || c.amount > best.amount ? c : best),
    null,
  );
  if (!data)
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-20 rounded-xl" />
        ))}
      </div>
    );
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={t("kpi.title")}>
      <Kpi label={t("kpi.total")} value={formatMoney(data.total)} hint={t("kpi.totalHint")} />
      <Kpi label={t("kpi.count")} value={String(data.rows.length)} />
      <Kpi
        label={t("kpi.top")}
        value={top ? top.name : "—"}
        hint={top ? formatMoney(top.amount) : undefined}
      />
      <Kpi label={t("kpi.fromDrawer")} value={formatMoney(data.from_drawer)} />
    </dl>
  );
}

function Expenses({ today }: { today: string }) {
  "use no memo";
  const { t } = useTranslation(["expenses", "common"]);
  const [period, setPeriod] = useState<Period>(() => periodFor("month", today));
  const [categoryId, setCategoryId] = useState("");
  const [search, setSearch] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const categories = useExpenseCategories();
  const list = useExpenseList(period, categoryId || null);
  const [editing, setEditing] = useState<ExpenseRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<ExpenseRow | null>(null);
  const [showCategories, setShowCategories] = useState(false);
  const rows = list.data?.rows ?? EMPTY_EXPENSES;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === "") return rows;
    return rows.filter((r) =>
      [r.category_name, r.payee, r.note, r.recorded_by_name, formatMoney(r.amount)].some((s) =>
        (s ?? "").toLowerCase().includes(q),
      ),
    );
  }, [rows, search]);
  const canAdd = categories.data?.some((c) => c.is_active) ?? false;

  const columns = useMemo<ColumnDef<ExpenseRow>[]>(
    () => [
      {
        id: "date",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("fields.date")} />,
        accessorFn: (r) => r.business_date,
        cell: ({ row }) => (
          <span className="font-mono text-sm whitespace-nowrap text-muted-foreground">
            {row.original.business_date}
          </span>
        ),
      },
      {
        id: "category",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("fields.category")} />,
        accessorFn: (r) => r.category_name,
        cell: ({ row }) => <span className="font-medium">{row.original.category_name}</span>,
      },
      {
        id: "description",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("columns.description")} />,
        accessorFn: (r) => describe(r),
        cell: ({ row }) => (
          <span className="block max-w-72 truncate text-sm text-muted-foreground">
            {describe(row.original) || "—"}
          </span>
        ),
      },
      {
        id: "method",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("fields.method")} />,
        accessorFn: (r) => (r.paid_from_drawer ? t("drawer") : t(`methods.${r.payment_method}`)),
        cell: ({ getValue }) => <span className="text-sm whitespace-nowrap">{getValue<string>()}</span>,
      },
      {
        id: "amount",
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title={t("columns.amount")} className="justify-end" />
        ),
        accessorFn: (r) => r.amount,
        cell: ({ row }) => (
          <span className="block text-right font-mono font-medium whitespace-nowrap tabular-nums">
            {formatMoney(row.original.amount)}
          </span>
        ),
      },
      {
        id: "actions",
        header: () => <span className="sr-only">{t("columns.actions")}</span>,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex justify-end gap-1">
            <Button
              type="button"
              size="icon-pos"
              variant="ghost"
              aria-label={t("edit")}
              onClick={(e) => {
                e.stopPropagation();
                setEditing(row.original);
              }}
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon-pos"
              variant="ghost"
              className="text-destructive hover:text-destructive"
              aria-label={t("delete.title")}
              onClick={(e) => {
                e.stopPropagation();
                setDeleting(row.original);
              }}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        ),
      },
    ],
    [t],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 is not React-Compiler-safe; opted out above
  const table = useReactTable({
    data: shown,
    columns,
    state: { sorting, columnVisibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    getRowId: (r) => r.id,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 25 } },
  });

  return (
    <section className="flex flex-col gap-6">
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
              aria-label={t("moreActions")}
            >
              <MoreVertical aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              className="min-h-10"
              disabled={!categories.data}
              onSelect={() => setShowCategories(true)}
            >
              <Tags aria-hidden />
              {t("categories.title")}
            </DropdownMenuItem>
            <Can perm="DATA_EXPORT">
              <ExportMenuItem kind="expenses" period={period} />
            </Can>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <Summary data={list.data} />

      <Card className="gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-border/60 p-4">
          <div className="relative min-w-56 flex-1 sm:max-w-xs">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Label htmlFor="exp-search" className="sr-only">
              {t("search")}
            </Label>
            <Input
              id="exp-search"
              type="search"
              placeholder={t("search")}
              className="h-12 rounded-xl pl-9 text-base"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <SelectField
            aria-label={t("fields.category")}
            value={categoryId}
            onValueChange={setCategoryId}
            options={[
              { value: "", label: t("allCategories") },
              ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
            ]}
            className="w-auto min-w-44 rounded-xl"
          />
          <PeriodPicker value={period} onChange={setPeriod} today={today} variant="select" />
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <DataTableViewOptions
              table={table}
              labels={{
                date: t("fields.date"),
                category: t("fields.category"),
                description: t("columns.description"),
                method: t("fields.method"),
                amount: t("columns.amount"),
              }}
            />
            <Button
              type="button"
              size="pos"
              className="rounded-xl"
              disabled={!canAdd}
              onClick={() => setEditing("new")}
            >
              <Plus aria-hidden />
              {t("add")}
            </Button>
          </div>
        </div>

        <div className="px-4 empty:hidden">
          <ErrorText error={list.error ?? categories.error} />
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
                    {search.trim() === "" ? t("empty") : t("noMatch")}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    tabIndex={0}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => setEditing(row.original)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setEditing(row.original);
                      }
                    }}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className="px-4 py-2">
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

      {editing && categories.data && (
        <ExpenseDialog
          key={editing === "new" ? "new" : editing.id}
          categories={categories.data}
          today={today}
          editing={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && <DeleteDialog expense={deleting} onClose={() => setDeleting(null)} />}
      {showCategories && categories.data && (
        <CategoriesDialog categories={categories.data} onClose={() => setShowCategories(false)} />
      )}
    </section>
  );
}

export function ExpensesScreen() {
  const today = useBusinessToday();
  return today.data ? <Expenses today={today.data} /> : null;
}
