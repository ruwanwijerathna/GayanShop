import { AlertTriangle, CheckCircle2, CloudCog, RefreshCw, RotateCcw, Server, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Can } from "@/components/auth/Can";
import { SettingsCard, StatusPill } from "@/components/common/SettingsCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CommandError } from "@/db/client";
import {
  useResolveDeadOp,
  useSyncDeadOps,
  useSyncInfo,
  useSyncLogs,
  useSyncNow,
  useSyncRegister,
  useSyncStatus,
} from "@/db/hooks";
import { translateError } from "@/i18n";

function when(iso: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

/** Register (or re-register) this counter with the owner's cloud account (`SYNC_MANAGE`, doc §6.5). */
function RegisterForm({ again, defaultUrl }: { again: boolean; defaultUrl: string }) {
  const { t, i18n } = useTranslation("sync");
  const register = useSyncRegister();
  const [serverUrl, setServerUrl] = useState(defaultUrl);
  const [anonKey, setAnonKey] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const error = register.error instanceof CommandError ? translateError(i18n.t, register.error.error) : null;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    register.mutate(
      {
        server_url: serverUrl,
        anon_key: anonKey,
        owner_email: email,
        owner_password: password,
        device_name: deviceName || null,
      },
      { onSettled: () => setPassword("") },
    );
  };
  const field = (
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    type = "text",
    fullWidth = false,
  ) => (
    <div className={`flex flex-col gap-1.5 ${fullWidth ? "sm:col-span-2" : ""}`}>
      <Label htmlFor={id} className="text-sm font-medium">
        {label}
      </Label>
      <Input
        id={id}
        type={type}
        className="h-10 text-sm"
        value={value}
        autoComplete="off"
        onChange={(e) => set(e.target.value)}
      />
    </div>
  );
  return (
    <form
      className="flex flex-col gap-4 rounded-lg border border-border/60 bg-muted/20 p-5"
      onSubmit={submit}
      aria-labelledby="sync-register-title"
    >
      <div className="flex flex-col gap-1">
        <h3 id="sync-register-title" className="text-base font-semibold">
          {again ? t("settings.reregisterTitle") : t("settings.registerTitle")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("settings.registerIntro")}</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {field("sync-url", t("settings.serverUrl"), serverUrl, setServerUrl)}
        {field("sync-key", t("settings.anonKey"), anonKey, setAnonKey)}
        {field("sync-email", t("settings.ownerEmail"), email, setEmail, "email")}
        {field("sync-password", t("settings.ownerPassword"), password, setPassword, "password")}
        {field("sync-device-name", t("settings.deviceName"), deviceName, setDeviceName, "text", true)}
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {register.isSuccess && (
        <p
          role="status"
          className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-success-surface p-3 text-sm text-success-foreground"
        >
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          {t("settings.registered", { code: register.data.device_code })}
        </p>
      )}
      <Button
        type="submit"
        className="h-9 self-start rounded-lg px-4 text-sm font-medium"
        disabled={register.isPending}
      >
        {register.isPending ? t("settings.registering") : t("settings.register")}
      </Button>
    </form>
  );
}

/** The ops the cloud refused: retry (sent again as the row is now) or discard. Both are audited. */
function DeadOps() {
  const { t, i18n } = useTranslation("sync");
  const dead = useSyncDeadOps();
  const resolve = useResolveDeadOp();
  if (!dead.data?.length) return null;
  return (
    <section
      className="flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4"
      aria-labelledby="sync-dead-title"
    >
      <div className="flex flex-col gap-1">
        <h3 id="sync-dead-title" className="text-base font-semibold text-destructive">
          {t("settings.deadTitle")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("settings.deadIntro")}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {dead.data.map((op) => (
          <li
            key={op.seq}
            className="flex flex-wrap items-center gap-3 rounded-lg border border-border/60 bg-card p-3"
          >
            <span className="flex-1">
              <span className="block font-mono text-xs sm:text-sm">
                {t("settings.deadRow", { table: op.table_name, id: op.row_id })}
              </span>
              {op.last_error && (
                <span className="mt-0.5 block text-xs text-destructive">{op.last_error}</span>
              )}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 rounded-lg px-3 text-xs font-medium"
              disabled={resolve.isPending}
              onClick={() =>
                resolve.mutate(
                  { seq: op.seq, action: "retry" },
                  {
                    onSuccess: () => toast.success(t("settings.retry")),
                    onError: (e) => {
                      if (e instanceof CommandError) toast.error(translateError(i18n.t, e.error));
                    },
                  },
                )
              }
            >
              <RotateCcw className="size-3.5" aria-hidden />
              {t("settings.retry")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="h-8 gap-1.5 rounded-lg px-3 text-xs font-medium"
              disabled={resolve.isPending}
              onClick={() =>
                resolve.mutate(
                  { seq: op.seq, action: "discard" },
                  {
                    onSuccess: () => toast.success(t("settings.discard")),
                    onError: (e) => {
                      if (e instanceof CommandError) toast.error(translateError(i18n.t, e.error));
                    },
                  },
                )
              }
            >
              <Trash2 className="size-3.5" aria-hidden />
              {t("settings.discard")}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Settings → Sync (doc §1.3, §6): status, "Sync now", registration, refused changes and recent activity. */
export function SyncSettings() {
  const { t, i18n } = useTranslation("sync");
  const lang = i18n.resolvedLanguage ?? "en";
  const status = useSyncStatus();
  const info = useSyncInfo();
  const logs = useSyncLogs(10);
  const syncNow = useSyncNow();
  const [registerAgain, setRegisterAgain] = useState(false);
  const s = status.data;
  const registered = info.data?.registered ?? false;
  const showForm = !registered || s?.state === "unauthorized" || registerAgain;
  const pillTone =
    s?.state === "synced"
      ? "ok"
      : s?.state === "unauthorized" || s?.state === "offline" || (s?.dead ?? 0) > 0
        ? "bad"
        : s?.state === "pending"
          ? "warn"
          : "idle";

  return (
    <SettingsCard
      sectionId="sync"
      id="sync-title"
      icon={<CloudCog />}
      title={t("settings.title")}
      description={t("settings.intro")}
      badge={
        s ? <StatusPill tone={pillTone}>{t(`pill.${s.state}`, { count: s.pending })}</StatusPill> : undefined
      }
      footer={
        registered ? (
          <>
            <Button
              type="button"
              className="h-9 gap-2 rounded-lg px-4 text-sm font-medium"
              disabled={syncNow.isPending}
              onClick={() =>
                syncNow.mutate(undefined, {
                  onSuccess: () => toast.success(t("settings.syncNow")),
                  onError: (e) => {
                    if (e instanceof CommandError) toast.error(translateError(i18n.t, e.error));
                  },
                })
              }
            >
              <RefreshCw className={`size-4 ${syncNow.isPending ? "animate-spin" : ""}`} aria-hidden />
              {t("settings.syncNow")}
            </Button>
            <Can perm="SYNC_MANAGE">
              {!showForm && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-9 rounded-lg px-4 text-sm font-medium"
                  onClick={() => setRegisterAgain(true)}
                >
                  {t("settings.reregisterTitle")}
                </Button>
              )}
            </Can>
          </>
        ) : undefined
      }
    >
      {s && (
        <dl className="grid grid-cols-1 gap-3 rounded-lg border border-border/60 bg-muted/20 p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">{t("settings.state")}</dt>
            <dd className="font-semibold">{t(`pill.${s.state}`, { count: s.pending })}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">{t("settings.lastSync")}</dt>
            <dd>
              {s.last_success_at
                ? t("settings.lastSuccess", { when: when(s.last_success_at, lang) })
                : t("settings.never")}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">{t("settings.queue")}</dt>
            <dd>{t("settings.pending", { count: s.pending })}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs font-medium text-muted-foreground">{t("settings.refused")}</dt>
            <dd>{t("settings.dead", { count: s.dead })}</dd>
          </div>
          {s.last_error && (
            <dd className="text-destructive sm:col-span-2 lg:col-span-4">
              {t("settings.lastError", { error: s.last_error })}
            </dd>
          )}
        </dl>
      )}
      {info.data?.server_url && (
        <div className="flex items-center gap-2.5 rounded-lg border border-border/60 bg-muted/20 px-4 py-2.5 font-mono text-xs break-all text-muted-foreground">
          <Server className="size-4 shrink-0" aria-hidden />
          <span>
            {t("settings.server", { url: info.data.server_url })}
            {info.data.device_code ? ` · ${t("settings.counter", { code: info.data.device_code })}` : ""}
          </span>
        </div>
      )}
      {s?.chain_broken.map((c) => (
        <p
          key={c.device_code}
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-warning/15 p-3.5 text-sm text-foreground"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden />
          <span>{t("settings.chainBroken", { code: c.device_code, seq: c.seq ?? "?" })}</span>
        </p>
      ))}
      <Can perm="SYNC_MANAGE">
        {showForm && <RegisterForm again={registered} defaultUrl={info.data?.server_url ?? ""} />}
        <DeadOps />
      </Can>
      <section
        className="flex flex-col gap-2.5 rounded-lg border border-border/60 bg-muted/20 p-4"
        aria-labelledby="sync-log-title"
      >
        <h3
          id="sync-log-title"
          className="text-sm font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {t("settings.logTitle")}
        </h3>
        {logs.data?.length ? (
          <ul className="flex flex-col divide-y divide-border/40 text-sm">
            {logs.data.map((l) => (
              <li
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
              >
                <span className="font-mono text-xs text-muted-foreground">{when(l.started_at, lang)}</span>
                <span>
                  {t("settings.logRow", {
                    direction: t(`settings.${l.direction === "push" ? "push" : "pull"}`),
                    result: l.error_code ?? l.result,
                    sent: l.rows_sent,
                    received: l.rows_received,
                    rejected: l.rows_rejected,
                  })}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("settings.noLog")}</p>
        )}
      </section>
    </SettingsCard>
  );
}
