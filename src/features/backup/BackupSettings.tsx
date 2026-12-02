import { Link } from "@tanstack/react-router";
import { CheckCircle2, Clock, FolderOpen, HardDriveDownload, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Can } from "@/components/auth/Can";
import { SettingsCard } from "@/components/common/SettingsCard";
import { Button } from "@/components/ui/button";
import { CommandError } from "@/db/client";
import { pickBackupFolder, useBackupNow, useBackupStatus } from "@/db/hooks";
import { translateError } from "@/i18n";
import { playCue } from "@/lib/audio";

/** "2 hours ago" in the UI language. */
export function relativeTime(iso: string, now: number, lang: string): string {
  const seconds = Math.round((Date.parse(iso) - now) / 1000);
  const fmt = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  const abs = Math.abs(seconds);
  if (abs < 60) return fmt.format(seconds, "second");
  if (abs < 3_600) return fmt.format(Math.round(seconds / 60), "minute");
  if (abs < 86_400) return fmt.format(Math.round(seconds / 3_600), "hour");
  return fmt.format(Math.round(seconds / 86_400), "day");
}

function useElapsed(running: boolean): number {
  const [started, setStarted] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!running) return;
    const begin = Date.now();
    const kick = window.setTimeout(() => {
      setStarted(begin);
      setNow(begin);
    }, 0);
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(timer);
    };
  }, [running]);
  return running && started !== null ? Math.floor((now - started) / 1_000) : 0;
}

/**
 * Settings → Backup (doc §3.9): pick a folder (a USB drive), take a verified copy while the till keeps
 * selling, and see when the last one was taken. The copy holds PIN hashes and phone numbers: say so.
 */
export function BackupSettings() {
  const { t, i18n } = useTranslation("backup");
  const status = useBackupStatus();
  const backup = useBackupNow();
  const [choosing, setChoosing] = useState(false);
  const elapsed = useElapsed(backup.isPending);

  const start = async () => {
    setChoosing(true);
    try {
      const dir = await pickBackupFolder();
      if (dir) {
        backup.mutate(dir, {
          onSuccess: (res) => {
            playCue("complete");
            toast.success(t("done", { path: res.path }));
          },
          onError: (e) => {
            playCue("error");
            if (e instanceof CommandError) toast.error(translateError(i18n.t, e.error));
          },
        });
      }
    } finally {
      setChoosing(false);
    }
  };

  const s = status.data;
  const error = backup.error instanceof CommandError ? translateError(i18n.t, backup.error.error) : null;
  return (
    <SettingsCard
      id="backup-title"
      icon={<HardDriveDownload />}
      title={t("title")}
      description={t("subtitle")}
      footer={
        <Can perm="BACKUP_CREATE">
          <Button
            type="button"
            className="h-9 gap-2 rounded-lg px-4 text-sm font-medium"
            disabled={choosing || backup.isPending}
            onClick={() => void start()}
          >
            <HardDriveDownload className="size-4" aria-hidden />
            {backup.isPending ? t("running", { seconds: elapsed }) : choosing ? t("choosing") : t("button")}
          </Button>
        </Can>
      }
    >
      <div className="flex flex-col divide-y divide-border/50 rounded-lg border border-border/60 bg-muted/20 px-4">
        <div className="flex items-start gap-3 py-3">
          <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="text-sm font-medium">
            {s?.last_at
              ? t("last", {
                  when: relativeTime(s.last_at, status.dataUpdatedAt, i18n.resolvedLanguage ?? "en"),
                })
              : t("never")}
          </p>
        </div>
        <div className="flex items-start gap-3 py-3">
          <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">
            {s?.last_auto_at
              ? t("auto.last", {
                  when: relativeTime(s.last_auto_at, status.dataUpdatedAt, i18n.resolvedLanguage ?? "en"),
                })
              : t("auto.never")}
          </p>
        </div>
        {s?.last_path && (
          <div className="flex items-start gap-3 py-3">
            <FolderOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <p className="font-mono text-xs break-all text-muted-foreground">
              {t("lastPath", { path: s.last_path })}
            </p>
          </div>
        )}
      </div>

      {s?.auto_error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
        >
          {t("auto.failing", { code: s.auto_error })}
        </p>
      )}

      <div className="flex items-start gap-3 rounded-lg border border-amber-500/25 bg-amber-500/10 p-3.5 text-sm text-foreground">
        <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-500" />
        <p>{t("warning")}</p>
      </div>

      {backup.isSuccess && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-emerald-500/25 bg-success-surface p-3.5 text-sm text-success-foreground"
        >
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium">{t("done", { path: backup.data.path })}</p>
            <p className="font-mono text-xs break-all opacity-90">
              {t("hash", { hash: backup.data.sha256 })}
            </p>
          </div>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
        >
          {error}
        </p>
      )}
    </SettingsCard>
  );
}

/** The back-office "Back up today" nudge (doc §3.9): no manual backup in 7 days and no cloud sync yet. */
export function BackupReminder() {
  const { t } = useTranslation("backup");
  const status = useBackupStatus();
  if (!status.data?.reminder_due) return null;
  return (
    <Can perm="BACKUP_CREATE">
      <div
        role="status"
        className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-2.5 shadow-xs"
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-500">
            <HardDriveDownload aria-hidden className="size-4" />
          </div>
          <p className="text-sm font-medium text-foreground">{t("reminder")}</p>
        </div>
        <Button
          asChild
          size="sm"
          variant="outline"
          className="h-8 shrink-0 rounded-lg px-3 text-xs font-medium"
        >
          <Link to="/settings">{t("reminderAction")}</Link>
        </Button>
      </div>
    </Can>
  );
}
