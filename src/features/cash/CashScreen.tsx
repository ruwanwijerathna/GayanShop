import {
  AlertTriangle,
  Banknote,
  Calculator,
  CheckCircle2,
  Coins,
  DoorOpen,
  LockKeyhole,
  Minus,
  Plus,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApprovalDialog } from "@/components/auth/ApprovalDialog";
import { Can } from "@/components/auth/Can";
import { ZReportDialog } from "@/components/receipt/ZReportDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CashSession, DrawerMovementKind, Perm, ZReport_Serialize as ZReport } from "@/db/bindings";
import { CommandError } from "@/db/client";
import {
  useCashSessionReport,
  useCloseCashSession,
  useCurrentCashSession,
  useDrawerMovement,
  useNoSale,
  useOpenCashSession,
  usePrinterProfile,
} from "@/db/hooks";
import { translateError } from "@/i18n";
import { playCue } from "@/lib/audio";
import { formatMoney, parseMajor } from "@/lib/money";
import { cn } from "@/lib/utils";
import { MovementList, ZReportView } from "./ZReportView";
import { CashHistory } from "./CashHistory";
import { PrintZButton } from "./PrintZButton";

/** Must match `commands::cash::DRAWER_TARGET`: the approval is bound to it. */
export const DRAWER_TARGET = "cash_drawer";

/** Sri Lankan notes and coins, in cents (mirrors `cash::LKR_DENOMINATIONS`). */
export const DENOMINATIONS = [500_000, 200_000, 100_000, 50_000, 10_000, 5_000, 2_000, 1_000, 500, 200, 100];

const FIELD = "h-12 text-base";

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Alert({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="rounded-md bg-destructive px-3 py-2 text-destructive-foreground">
      {message}
    </p>
  ) : null;
}

/** Σ value × count of a denomination count (cents). */
export function denominationTotal(counts: Record<number, string>): number | null {
  let total = 0;
  for (const value of DENOMINATIONS) {
    const raw = (counts[value] ?? "").trim();
    if (raw === "") continue;
    if (!/^\d{1,6}$/.test(raw)) return null;
    total += value * Number.parseInt(raw, 10);
  }
  return total;
}

function OpenSessionForm() {
  const { t, i18n } = useTranslation(["cash", "common"]);
  const openSession = useOpenCashSession();
  const [float, setFloat] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const serverError =
    openSession.error instanceof CommandError ? translateError(i18n.t, openSession.error.error) : null;
  return (
    <form
      aria-labelledby="open-title"
      className="flex max-w-md flex-col gap-4 rounded-lg border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const cents = float.trim() === "" ? 0 : parseMajor(float);
        if (cents === null) {
          setLocalError(t("moneyInvalid"));
          playCue("error");
          return;
        }
        setLocalError(null);
        openSession.mutate(cents, {
          onSuccess: () => toast.success(t("open.title")),
          onError: () => playCue("error"),
        });
      }}
    >
      <h2 id="open-title" className="text-xl font-semibold">
        {t("open.title")}
      </h2>
      <p className="text-muted-foreground">{t("noSession")}</p>
      <Field id="opening-float" label={t("open.float")}>
        <Input
          id="opening-float"
          inputMode="decimal"
          className={`${FIELD} font-mono`}
          value={float}
          onChange={(e) => setFloat(e.target.value)}
        />
      </Field>
      <Alert message={localError ?? serverError} />
      <Button type="submit" size="pos-lg" disabled={openSession.isPending}>
        <Banknote aria-hidden />
        {t("open.submit")}
      </Button>
    </form>
  );
}

type Mode =
  { kind: "movement"; movement: DrawerMovementKind } | { kind: "noSale" } | { kind: "close" } | null;
type Pending = { perm: Perm; retry: (approvalId: string) => void } | null;

function MovementForm({
  movement,
  onDone,
  onApproval,
}: {
  movement: DrawerMovementKind;
  onDone: () => void;
  onApproval: (p: Pending) => void;
}) {
  const { t, i18n } = useTranslation(["cash", "common"]);
  const move = useDrawerMovement();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const serverError =
    move.error instanceof CommandError && !move.error.needsApproval
      ? translateError(i18n.t, move.error.error)
      : null;

  const run = (approvalId: string | null) => {
    const cents = parseMajor(amount);
    if (cents === null) {
      setLocalError(t("moneyInvalid"));
      playCue("error");
      return;
    }
    setLocalError(null);
    move.mutate(
      { input: { kind: movement, amount: cents, reason }, approvalId },
      {
        onSuccess: () => {
          playCue("complete");
          toast.success(t(`movement.${movement}`));
          onDone();
        },
        onError: (e) => {
          if (e instanceof CommandError && e.needsApproval) {
            onApproval({ perm: "CASH_PAY_IN_OUT", retry: (id) => run(id) });
          } else {
            playCue("error");
          }
        },
      },
    );
  };

  const title = movement === "pay_in" ? t("movement.payInTitle") : t("movement.payOutTitle");
  return (
    <form
      aria-label={title}
      className="flex flex-col gap-3 rounded-md bg-muted p-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(null);
      }}
    >
      <h3 className="font-semibold">{title}</h3>
      <Field id="movement-amount" label={t("movement.amount")}>
        <Input
          id="movement-amount"
          inputMode="decimal"
          className={`${FIELD} font-mono`}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <Field id="movement-reason" label={t("movement.reason")} hint={t("movement.reasonHint")}>
        <Input
          id="movement-reason"
          className={FIELD}
          value={reason}
          maxLength={120}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <Alert message={localError ?? serverError} />
      <div className="flex gap-2">
        <Button type="submit" size="pos" disabled={move.isPending}>
          {t("movement.submit")}
        </Button>
        <Button type="button" size="pos" variant="outline" onClick={onDone}>
          {t("common:actions.cancel")}
        </Button>
      </div>
    </form>
  );
}

function NoSaleForm({ onDone, onApproval }: { onDone: () => void; onApproval: (p: Pending) => void }) {
  const { t, i18n } = useTranslation(["cash", "common"]);
  const noSale = useNoSale();
  const [reason, setReason] = useState("");
  const serverError =
    noSale.error instanceof CommandError && !noSale.error.needsApproval
      ? translateError(i18n.t, noSale.error.error)
      : null;
  const run = (approvalId: string | null) =>
    noSale.mutate(
      { reason, approvalId },
      {
        onSuccess: () => {
          playCue("complete");
          toast.success(t("noSale.title"));
          onDone();
        },
        onError: (e) => {
          if (e instanceof CommandError && e.needsApproval) {
            onApproval({ perm: "DRAWER_NO_SALE", retry: (id) => run(id) });
          } else {
            playCue("error");
          }
        },
      },
    );
  return (
    <form
      aria-label={t("noSale.title")}
      className="flex flex-col gap-3 rounded-md bg-muted p-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(null);
      }}
    >
      <h3 className="font-semibold">{t("noSale.title")}</h3>
      <Field id="no-sale-reason" label={t("noSale.reason")}>
        <Input
          id="no-sale-reason"
          className={FIELD}
          value={reason}
          maxLength={120}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <Alert message={serverError} />
      <div className="flex gap-2">
        <Button type="submit" size="pos" disabled={noSale.isPending}>
          {t("noSale.submit")}
        </Button>
        <Button type="button" size="pos" variant="outline" onClick={onDone}>
          {t("common:actions.cancel")}
        </Button>
      </div>
    </form>
  );
}

function CloseForm({
  expected,
  onDone,
  onClosed,
}: {
  expected: number | null;
  onDone: () => void;
  onClosed: (z: ZReport) => void;
}) {
  const { t, i18n } = useTranslation(["cash", "common"]);
  const close = useCloseCashSession();
  const [counted, setCounted] = useState("");
  const [byTotal, setByTotal] = useState(true);
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const serverError = close.error instanceof CommandError ? translateError(i18n.t, close.error.error) : null;

  const total = byTotal ? parseMajor(counted) : denominationTotal(counts);
  // Over / short, said in words (never colour alone) before anything is confirmed.
  let verdict: string | null = null;
  if (expected !== null && total !== null) {
    const diff = total - expected;
    verdict =
      diff === 0
        ? t("close.diff.exact")
        : diff < 0
          ? t("close.diff.short", { amount: formatMoney(-diff) })
          : t("close.diff.over", { amount: formatMoney(diff) });
  }

  const submit = () => {
    if (total === null) {
      setLocalError(t("moneyInvalid"));
      playCue("error");
      return;
    }
    setLocalError(null);
    const denominations = byTotal
      ? null
      : DENOMINATIONS.filter((v) => (counts[v] ?? "").trim() !== "").map((value) => ({
          value,
          count: Number.parseInt(counts[value] ?? "0", 10),
        }));
    close.mutate(
      { counted_cash: total, denominations, note: note.trim() === "" ? null : note },
      {
        onSuccess: (z) => {
          playCue("complete");
          toast.success(t("close.title"));
          onClosed(z);
        },
        onError: () => {
          setConfirming(false);
          playCue("error");
        },
      },
    );
  };

  return (
    <form
      aria-label={t("close.title")}
      className="flex flex-col gap-5 rounded-xl border border-border bg-card/80 p-5 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (confirming) submit();
        else if (total === null) {
          setLocalError(t("moneyInvalid"));
          playCue("error");
        } else {
          setLocalError(null);
          setConfirming(true);
        }
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 pb-4">
        <div>
          <h3 className="text-lg font-semibold tracking-tight">{t("close.title")}</h3>
          {!byTotal && <p className="mt-0.5 text-sm text-muted-foreground">{t("close.countHint")}</p>}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => setByTotal((v) => !v)}
        >
          {byTotal ? (
            <Coins className="h-4 w-4" aria-hidden />
          ) : (
            <Calculator className="h-4 w-4" aria-hidden />
          )}
          {byTotal ? t("close.enterNotes") : t("close.enterTotal")}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-7">
          {byTotal ? (
            <Field id="counted-cash" label={t("close.counted")}>
              <Input
                id="counted-cash"
                inputMode="decimal"
                placeholder="0.00"
                className={`${FIELD} font-mono text-lg`}
                value={counted}
                onChange={(e) => setCounted(e.target.value)}
              />
            </Field>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {DENOMINATIONS.map((v) => {
                const raw = (counts[v] ?? "").trim();
                const parsedCount = /^\d{1,6}$/.test(raw) ? Number.parseInt(raw, 10) : 0;
                const lineTotal = parsedCount > 0 ? v * parsedCount : null;
                return (
                  <div
                    key={v}
                    className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-background/70 p-3 transition-colors focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/30"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor={`denom-${v}`} className="text-xs font-semibold text-foreground">
                        {t("close.denomination", { value: formatMoney(v).replace("Rs ", "") })}
                      </Label>
                      {lineTotal !== null && (
                        <span className="font-mono text-[11px] font-medium text-primary tabular-nums">
                          {formatMoney(lineTotal)}
                        </span>
                      )}
                    </div>
                    <Input
                      id={`denom-${v}`}
                      inputMode="numeric"
                      placeholder="0"
                      className="h-10 text-right font-mono text-base tabular-nums"
                      value={counts[v] ?? ""}
                      onChange={(e) => setCounts((c) => ({ ...c, [v]: e.target.value }))}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4 rounded-xl border border-border/70 bg-background/60 p-4 lg:col-span-5">
          <dl className="grid grid-cols-2 gap-3" aria-live="polite">
            {expected !== null && (
              <div className="flex flex-col gap-0.5">
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {t("close.shouldBe")}
                </dt>
                <dd className="font-mono text-lg font-semibold tabular-nums">{formatMoney(expected)}</dd>
              </div>
            )}
            <div className={cn("flex flex-col gap-0.5", expected !== null && "text-right")}>
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {t("close.youCounted")}
              </dt>
              <dd className="font-mono text-lg font-semibold tabular-nums">
                {total === null ? "–" : formatMoney(total)}
              </dd>
            </div>
            {verdict && expected !== null && total !== null && (
              <dd
                className={cn(
                  "col-span-2 mt-1 flex items-center gap-2 rounded-lg border px-3 py-2 text-base font-semibold",
                  total === expected && "border-primary/30 bg-success-surface text-success-foreground",
                  total < expected && "border-destructive/30 bg-destructive/10 text-destructive",
                  total > expected && "border-warning/30 bg-warning/10 text-warning",
                )}
              >
                {total === expected ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
                )}
                <span>{verdict}</span>
              </dd>
            )}
          </dl>

          <Field id="close-note" label={t("close.note")}>
            <Input
              id="close-note"
              className={FIELD}
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <Alert message={localError ?? serverError} />
          {confirming && (
            <p
              role="status"
              className="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm font-medium text-warning"
            >
              {t("close.confirm")}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="submit" size="pos" className="flex-1" disabled={close.isPending}>
              {confirming ? t("close.confirmYes") : t("close.submit")}
            </Button>
            <Button
              type="button"
              size="pos"
              variant="outline"
              onClick={confirming ? () => setConfirming(false) : onDone}
            >
              {confirming ? t("close.back") : t("common:actions.cancel")}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-mono text-lg font-semibold">{value}</dd>
    </div>
  );
}

/** The open shift: what should be in the drawer right now, the four things a cashier does, and the day's cash movements. */
function SessionPanel({ session, onClosed }: { session: CashSession; onClosed: (z: ZReport) => void }) {
  const { t, i18n } = useTranslation(["cash", "common"]);
  const live = useCashSessionReport(session.id).data ?? null;
  const [mode, setMode] = useState<Mode>(null);
  const [pending, setPending] = useState<Pending>(null);
  const done = () => setMode(null);
  const opened = new Date(session.opened_at).toLocaleTimeString(
    i18n.resolvedLanguage === "si" ? "si-LK" : "en-LK",
    { hour: "2-digit", minute: "2-digit" },
  );

  return (
    <section aria-labelledby="session-title" className="flex flex-col gap-5">
      <div className="flex flex-col gap-4 rounded-lg border border-border p-5">
        <header>
          <h2 id="session-title" className="text-xl font-semibold">
            {t("session.title")}
          </h2>
          <p className="text-muted-foreground">
            {t("session.openedBy", { name: session.opened_by_name, time: opened })} · {session.business_date}
          </p>
        </header>
        <div>
          <p className="text-muted-foreground">{t("live.expected")}</p>
          <p className="text-5xl leading-tight font-bold tabular-nums" data-testid="expected-cash">
            {formatMoney(live?.expected_cash ?? session.opening_float)}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label={t("z.float")} value={formatMoney(live?.opening_float ?? session.opening_float)} />
          <Stat label={t("z.cashSales")} value={formatMoney(live?.cash_sales ?? 0)} />
          <Stat label={t("z.payIns")} value={formatMoney(live?.pay_ins ?? 0)} />
          <Stat label={t("z.payOuts")} value={formatMoney(live?.pay_outs ?? 0)} />
          <Stat label={t("z.sales")} value={String(live?.sales_count ?? 0)} />
          <Stat label={t("live.sales")} value={formatMoney(live?.sales_total ?? 0)} />
        </dl>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          size="pos"
          variant="outline"
          onClick={() => setMode({ kind: "movement", movement: "pay_in" })}
        >
          <Plus aria-hidden />
          {t("actions.payIn")}
        </Button>
        <Button
          type="button"
          size="pos"
          variant="outline"
          onClick={() => setMode({ kind: "movement", movement: "pay_out" })}
        >
          <Minus aria-hidden />
          {t("actions.payOut")}
        </Button>
        <Button type="button" size="pos" variant="outline" onClick={() => setMode({ kind: "noSale" })}>
          <DoorOpen aria-hidden />
          {t("actions.noSale")}
        </Button>
        <span className="flex-1" />
        <Can perm="CASH_SESSION_MANAGE">
          <Button type="button" size="pos" onClick={() => setMode({ kind: "close" })}>
            <LockKeyhole aria-hidden />
            {t("actions.close")}
          </Button>
        </Can>
      </div>
      {mode?.kind === "close" && (
        <CloseForm expected={live?.expected_cash ?? null} onDone={done} onClosed={onClosed} />
      )}

      <div
        className={cn(
          "grid grid-cols-1 gap-5 items-start",
          (mode?.kind === "movement" || mode?.kind === "noSale") && "lg:grid-cols-2",
        )}
      >
        {mode?.kind === "movement" && (
          <MovementForm key={mode.movement} movement={mode.movement} onDone={done} onApproval={setPending} />
        )}
        {mode?.kind === "noSale" && <NoSaleForm onDone={done} onApproval={setPending} />}

        <section
          aria-labelledby="movements-title"
          className="flex flex-col gap-3 rounded-xl border border-border bg-card/50 p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 id="movements-title" className="text-lg font-semibold">
              {t("movements.title")}
            </h3>
            {live && live.drawer.length > 0 && (
              <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-xs font-medium text-muted-foreground">
                {live.drawer.length}
              </span>
            )}
          </div>
          {live && live.drawer.length > 0 ? (
            <MovementList items={live.drawer} />
          ) : (
            <p className="text-sm text-muted-foreground">{t("movements.empty")}</p>
          )}
        </section>
      </div>

      {pending && (
        <ApprovalDialog
          open
          perm={pending.perm}
          targetRef={DRAWER_TARGET}
          onApproved={(id) => {
            const retry = pending.retry;
            setPending(null);
            retry(id);
          }}
          onCancel={() => setPending(null)}
        />
      )}
    </section>
  );
}

function Today() {
  const { t, i18n } = useTranslation(["cash", "common"]);
  const current = useCurrentCashSession();
  const printerProfile = usePrinterProfile();
  const [closed, setClosed] = useState<ZReport | null>(null);
  const [previewReport, setPreviewReport] = useState<ZReport | null>(null);
  const loadError =
    current.error instanceof CommandError ? translateError(i18n.t, current.error.error) : null;

  const previewBeforePrint =
    Boolean(printerProfile.data?.preview_before_print) ||
    localStorage.getItem("pos_preview_receipt") === "true";

  const handleClosed = (z: ZReport) => {
    setClosed(z);
    if (previewBeforePrint) {
      setPreviewReport(z);
    }
  };

  if (closed) {
    return (
      <>
        <ZReportView
          report={closed}
          actions={
            <>
              <PrintZButton sessionId={closed.session.id} report={closed} />
              <Button type="button" size="pos" onClick={() => setClosed(null)}>
                {t("z.done")}
              </Button>
            </>
          }
        />
        <ZReportDialog report={previewReport} isReprint={false} onClose={() => setPreviewReport(null)} />
      </>
    );
  }
  return (
    <>
      <Alert message={loadError} />
      {current.isLoading ? (
        <p className="text-muted-foreground">{t("common:table.loading")}</p>
      ) : current.data ? (
        <SessionPanel session={current.data} onClosed={handleClosed} />
      ) : (
        <Can perm="CASH_SESSION_MANAGE" fallback={<p>{t("noSession")}</p>}>
          <OpenSessionForm />
        </Can>
      )}
    </>
  );
}

/** The counter's cash drawer (doc §3.4): Today (open, pay in/out, no-sale, guided close) and History. */
export function CashScreen() {
  const { t } = useTranslation("cash");
  return (
    <section className="flex flex-col gap-6">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
      </header>
      <Today />
      <CashHistory />
    </section>
  );
}
