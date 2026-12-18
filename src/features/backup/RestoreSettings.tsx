import { FolderSearch, History, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { OwnerPinDialog } from "@/components/auth/OwnerPinDialog";
import { SettingsCard } from "@/components/common/SettingsCard";
import { Button } from "@/components/ui/button";
import { CommandError } from "@/db/client";
import { pickRestoreFile, useRestoreCandidates, useRestoreStage } from "@/db/hooks";
import { translateError } from "@/i18n";

function when(iso: string, lang: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

function megabytes(bytes: number, lang: string): string {
  return new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(bytes / 1_048_576);
}

/**
 * Settings → Backup → Restore (Owner only, `BACKUP_RESTORE`; doc §8 Phase 4). Choose an automatic or manual
 * backup, or any backup file. The current database is backed up first, the app restarts, and the Owner
 * finishes the restore before the till reopens.
 */
export function RestoreSettings() {
  const { t, i18n } = useTranslation("backup");
  const lang = i18n.resolvedLanguage ?? "en";
  const candidates = useRestoreCandidates();
  const stage = useRestoreStage();
  const [chosen, setChosen] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const error = stage.error instanceof CommandError ? translateError(i18n.t, stage.error.error) : null;

  const pick = async () => {
    setPicking(true);
    try {
      const path = await pickRestoreFile();
      if (path) setChosen(path);
    } finally {
      setPicking(false);
    }
  };

  return (
    <SettingsCard
      id="restore-title"
      icon={<History />}
      title={t("restore.title")}
      description={t("restore.intro")}
      footer={
        <Button
          type="button"
          variant="outline"
          className="h-9 gap-2 rounded-lg px-4 text-sm font-medium"
          disabled={picking}
          onClick={() => void pick()}
        >
          <FolderSearch className="size-4" aria-hidden />
          {t("restore.pickFile")}
        </Button>
      }
    >
      {candidates.data && candidates.data.length > 0 ? (
        <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto rounded-lg border border-border/60 bg-muted/20 p-2.5">
          {candidates.data.map((c) => (
            <li key={c.path}>
              <Button
                type="button"
                variant={chosen === c.path ? "default" : "outline"}
                aria-pressed={chosen === c.path}
                className="h-auto w-full justify-between rounded-lg px-3 py-2.5 text-left"
                onClick={() => setChosen(c.path)}
              >
                <span className="text-sm font-medium">
                  {t(`restore.kind.${c.kind}`)} · {when(c.taken_at, lang)}
                </span>
                <span className="font-mono text-xs font-normal opacity-80">
                  {t("restore.size", { mb: megabytes(c.size_bytes, lang) })}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-border/60 bg-muted/20 px-4 py-6 text-center text-sm text-muted-foreground">
          {t("restore.none")}
        </p>
      )}
      {chosen && (
        <div
          className="flex flex-col gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-4"
          role="group"
          aria-label={t("restore.confirmTitle")}
        >
          <p className="flex items-start gap-2 text-sm font-semibold text-destructive">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t("restore.confirmTitle")}
          </p>
          <p className="font-mono text-xs break-all text-foreground/90">{chosen}</p>
          <p className="text-sm text-muted-foreground">{t("restore.confirmBody")}</p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {stage.isSuccess ? (
            <p role="status" className="rounded-lg bg-success-surface p-3 text-sm text-success-foreground">
              {t("restore.restarting")}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="destructive"
                className="h-9 rounded-lg px-4 text-sm font-medium"
                disabled={stage.isPending}
                onClick={() => setPinOpen(true)}
              >
                {stage.isPending ? t("restore.staging") : t("restore.confirm")}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-9 rounded-lg px-4 text-sm font-medium"
                disabled={stage.isPending}
                onClick={() => setChosen(null)}
              >
                {t("restore.cancel")}
              </Button>
            </div>
          )}
        </div>
      )}
      <OwnerPinDialog
        open={pinOpen}
        title={t("restore.pinTitle")}
        description={t("restore.pinDescription")}
        busy={stage.isPending}
        busyLabel={t("restore.staging")}
        onCancel={() => setPinOpen(false)}
        onSuccess={() => {
          setPinOpen(false);
          if (chosen) stage.mutate(chosen);
        }}
      />
    </SettingsCard>
  );
}
