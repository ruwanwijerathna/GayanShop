// Activity & Audit log (doc §3.6) — Owner-only (owner-tier: Owner and Support). The complete, tamper-evident
// trail: every event with its time, the actor and their role, the action, the record it touched, and the full
// payload, plus hash-chain verification. Action, staff and text filters and sorting act on the loaded entries;
// the period filter is applied in Rust, and older entries load on demand.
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
import { ChevronDown, ChevronRight, Search, ShieldCheck } from "lucide-react";
import { Fragment, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { SelectField } from "@/components/common/SelectField";
import { DataTableColumnHeader } from "@/components/data-table/DataTableColumnHeader";
import { DataTablePagination } from "@/components/data-table/DataTablePagination";
import { DataTableViewOptions } from "@/components/data-table/DataTableViewOptions";
import { PeriodPicker } from "@/components/period/PeriodPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { AuditLogRow, ChainReport, Period } from "@/db/bindings";
import { CommandError } from "@/db/client";
import { useAuditPages, useAuditVerify, useBusinessToday } from "@/db/hooks";
import { translateError } from "@/i18n";

const ALL = "all";
const EMPTY_ROWS: AuditLogRow[] = [];

function ChainResult({ report }: { report: ChainReport }) {
  const { t } = useTranslation("app");
  const device = report.device_id.slice(0, 8);
  if (report.ok)
    return (
      <li className="text-success-foreground">{t("audit.chainOk", { device, rows: report.rows_checked })}</li>
    );
  const brk = report.first_break;
  return (
    <li className="font-semibold text-destructive">
      {t("audit.chainBroken", {
        device,
        seq: brk?.device_seq ?? "?",
        reason: brk ? t(`audit.reasons.${brk.reason}`) : "",
      })}
    </li>
  );
}

/** Pretty-print the stored metadata JSON; fall back to the raw string if it isn't JSON. */
function formatPayload(metadata: string): string {
  try {
    return JSON.stringify(JSON.parse(metadata), null, 2);
  } catch {
    return metadata;
  }
}

function Details({ row }: { row: AuditLogRow }) {
  const { t } = useTranslation("app");
  return (
    <div className="flex flex-col gap-3 border-t border-border/60 bg-muted/20 p-4 text-sm">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-border/60 bg-background/60 px-3 py-2">
          <dt className="text-[11px] font-medium text-muted-foreground">{t("audit.approvedBy")}</dt>
          <dd className="mt-0.5 font-medium">{row.approver_name ?? "—"}</dd>
        </div>
        <div className="rounded-lg border border-border/60 bg-background/60 px-3 py-2">
          <dt className="text-[11px] font-medium text-muted-foreground">{t("audit.counter")}</dt>
          <dd className="mt-0.5 font-mono text-xs">{row.device_id.slice(0, 8)}</dd>
        </div>
        <div className="rounded-lg border border-border/60 bg-background/60 px-3 py-2">
          <dt className="text-[11px] font-medium text-muted-foreground">{t("audit.seq")}</dt>
          <dd className="mt-0.5 font-mono text-xs font-semibold tabular-nums">{row.device_seq}</dd>
        </div>
        <div className="min-w-0 rounded-lg border border-border/60 bg-background/60 px-3 py-2">
          <dt className="text-[11px] font-medium text-muted-foreground">{t("audit.target")}</dt>
          <dd className="mt-0.5 truncate font-mono text-xs">
            {row.entity_type ? `${row.entity_type}${row.entity_id ? ` · ${row.entity_id}` : ""}` : "—"}
          </dd>
        </div>
      </dl>
      <div>
        <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          {t("audit.payload")}
        </p>
        <pre className="max-h-60 overflow-auto rounded-lg border border-border/60 bg-background/80 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
          {formatPayload(row.metadata)}
        </pre>
      </div>
    </div>
  );
}

/** Audit trail viewer — Owner-only (Rust's require_owner enforces). */
export function AuditLogScreen() {
  "use no memo";
  const { t, i18n } = useTranslation(["app", "common"]);
  const today = useBusinessToday();
  const [period, setPeriod] = useState<Period>({ kind: "all_time" });
  const [search, setSearch] = useState("");
  const [action, setAction] = useState(ALL);
  const [staff, setStaff] = useState(ALL);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const pages = useAuditPages(period);
  const verify = useAuditVerify();
  const rows = useMemo(() => pages.data?.pages.flatMap((p) => p.rows) ?? EMPTY_ROWS, [pages.data]);

  const actionLabel = useCallback(
    (code: string) => (i18n.exists(`app:audit.actions.${code}`) ? t(`audit.actions.${code}`) : code),
    [t, i18n],
  );

  // Distinct actions and actors present in the loaded entries, for the filter dropdowns.
  const actions = useMemo(
    () =>
      [...new Set(rows.map((r) => r.action))].sort((a, b) => actionLabel(a).localeCompare(actionLabel(b))),
    [rows, actionLabel],
  );
  const staffNames = useMemo(
    () => [...new Set(rows.map((r) => r.staff_name).filter((n): n is string => Boolean(n)))].sort(),
    [rows],
  );

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (action !== ALL && r.action !== action) return false;
      if (staff !== ALL && r.staff_name !== staff) return false;
      if (q === "") return true;
      return [r.staff_name, r.staff_role, actionLabel(r.action), r.entity_type, r.entity_id, r.metadata].some(
        (s) => (s ?? "").toLowerCase().includes(q),
      );
    });
  }, [rows, search, action, staff, actionLabel]);

  const columns = useMemo<ColumnDef<AuditLogRow>[]>(
    () => [
      {
        id: "expander",
        header: () => null,
        enableSorting: false,
        enableHiding: false,
        size: 40,
        cell: ({ row }) => {
          const open = expanded.has(row.original.id);
          return (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8 rounded-lg text-muted-foreground hover:text-foreground"
              aria-label={open ? t("audit.collapse") : t("audit.expand")}
              aria-expanded={open}
              onClick={(e) => {
                e.stopPropagation();
                setExpanded((prev) => {
                  const next = new Set(prev);
                  if (next.has(row.original.id)) next.delete(row.original.id);
                  else next.add(row.original.id);
                  return next;
                });
              }}
            >
              {open ? (
                <ChevronDown className="size-4" aria-hidden />
              ) : (
                <ChevronRight className="size-4" aria-hidden />
              )}
            </Button>
          );
        },
      },
      {
        id: "when",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("audit.when")} />,
        accessorFn: (r) => r.created_at,
        cell: ({ row }) => (
          <span className="font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {new Date(row.original.created_at).toLocaleString(
              i18n.resolvedLanguage === "si" ? "si-LK" : "en-LK",
            )}
          </span>
        ),
      },
      {
        id: "staff",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("audit.staff")} />,
        accessorFn: (r) => r.staff_name ?? "",
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{row.original.staff_name ?? t("audit.system")}</span>
            {row.original.staff_role && (
              <Badge variant="outline" className="shrink-0 px-2 py-0 text-[11px] font-normal">
                {row.original.staff_role}
              </Badge>
            )}
          </div>
        ),
      },
      {
        id: "action",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("audit.action")} />,
        accessorFn: (r) => actionLabel(r.action),
        cell: ({ row, getValue }) => {
          const code = row.original.action;
          const isWarn = code.includes("FAIL") || code.includes("VOID") || code.includes("ERASE");
          return (
            <Badge variant={isWarn ? "destructive" : "secondary"} className="whitespace-nowrap font-normal">
              {getValue<string>()}
            </Badge>
          );
        },
      },
      {
        id: "target",
        header: ({ column }) => <DataTableColumnHeader column={column} title={t("audit.target")} />,
        accessorFn: (r) => (r.entity_type ? `${r.entity_type} ${r.entity_id ?? ""}` : ""),
        cell: ({ row }) =>
          row.original.entity_type ? (
            <span className="font-mono text-xs">
              {row.original.entity_type}
              {row.original.entity_id && (
                <span className="text-muted-foreground"> · {row.original.entity_id.slice(0, 12)}</span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
    ],
    [t, i18n.resolvedLanguage, expanded, actionLabel],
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

  const loadError = pages.error instanceof CommandError ? translateError(i18n.t, pages.error.error) : null;
  const verifyError =
    verify.error instanceof CommandError ? translateError(i18n.t, verify.error.error) : null;

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("audit.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("audit.subtitle")}</p>
        </div>
        <Button
          type="button"
          size="pos"
          variant="outline"
          className="rounded-xl"
          disabled={verify.isPending}
          onClick={() => verify.mutate()}
        >
          <ShieldCheck aria-hidden />
          {verify.isPending ? t("audit.verifying") : t("audit.verify")}
        </Button>
      </header>

      {verify.data && (
        <ul aria-live="polite" className="rounded-xl border border-border p-3 text-sm">
          {verify.data.map((r) => (
            <ChainResult key={r.device_id} report={r} />
          ))}
        </ul>
      )}
      {(loadError ?? verifyError) && (
        <p role="alert" className="rounded-md bg-destructive px-3 py-2 text-destructive-foreground">
          {loadError ?? verifyError}
        </p>
      )}

      <Card className="gap-0 overflow-hidden py-0 shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b border-border/60 p-4">
          <div className="relative min-w-56 flex-1 sm:max-w-xs">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Label htmlFor="audit-search" className="sr-only">
              {t("audit.search")}
            </Label>
            <Input
              id="audit-search"
              type="search"
              placeholder={t("audit.search")}
              className="h-12 rounded-xl pl-9 text-base"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <SelectField
            aria-label={t("audit.action")}
            value={action}
            onValueChange={setAction}
            options={[
              { value: ALL, label: t("audit.filters.allActions") },
              ...actions.map((a) => ({ value: a, label: actionLabel(a) })),
            ]}
            className="w-auto min-w-44 rounded-xl"
          />
          <SelectField
            aria-label={t("audit.staff")}
            value={staff}
            onValueChange={setStaff}
            options={[
              { value: ALL, label: t("audit.filters.allStaff") },
              ...staffNames.map((n) => ({ value: n, label: n })),
            ]}
            className="w-auto min-w-40 rounded-xl"
          />
          {today.data && (
            <PeriodPicker value={period} onChange={setPeriod} today={today.data} variant="select" />
          )}
          <DataTableViewOptions
            table={table}
            labels={{
              when: t("audit.when"),
              staff: t("audit.staff"),
              action: t("audit.action"),
              target: t("audit.target"),
            }}
          />
        </div>

        <div className="overflow-x-auto">
          <Table aria-label={t("audit.title")}>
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
              {pages.isLoading ? (
                Array.from({ length: 6 }).map((_, i) => (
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
                    {rows.length === 0 ? t("audit.empty") : t("audit.noMatch")}
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => (
                  <Fragment key={row.id}>
                    <TableRow
                      tabIndex={0}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() =>
                        setExpanded((prev) => {
                          const next = new Set(prev);
                          if (next.has(row.original.id)) next.delete(row.original.id);
                          else next.add(row.original.id);
                          return next;
                        })
                      }
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setExpanded((prev) => {
                            const next = new Set(prev);
                            if (next.has(row.original.id)) next.delete(row.original.id);
                            else next.add(row.original.id);
                            return next;
                          });
                        }
                      }}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id} className="px-4 py-2.5 align-middle">
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>
                    {expanded.has(row.original.id) && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={row.getVisibleCells().length} className="p-0">
                          <Details row={row.original} />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1">
            <DataTablePagination table={table} />
          </div>
          {pages.hasNextPage && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mr-4"
              disabled={pages.isFetchingNextPage}
              onClick={() => void pages.fetchNextPage()}
            >
              {t("audit.loadMore")}
            </Button>
          )}
        </div>
      </Card>
    </section>
  );
}
