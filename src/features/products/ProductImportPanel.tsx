import { useQueryClient } from "@tanstack/react-query";
import { Download, FileUp } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "@/app/session";
import { Button } from "@/components/ui/button";
import { commands, type ImportProductRow } from "@/db/bindings";
import { CommandError, unwrap } from "@/db/client";
import { translateError } from "@/i18n";
import { hasPerm } from "@/lib/permissions";
import { buildImport, IMPORT_COLUMNS, IMPORT_TEMPLATE, type ImportRow } from "./productImport";

const IMPORT_BATCH_SIZE = 100;

type Outcome = {
  created: number;
  updated: number;
  failed: { line: number; message: string }[];
};

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([IMPORT_TEMPLATE], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "products-template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

/** Import products from a CSV file: pick, review the checked rows, then bulk-import in batches. */
export function ProductImportPanel() {
  const { t, i18n } = useTranslation("products");
  const { session } = useSession();
  const qc = useQueryClient();
  const canViewCost = hasPerm(session, "VIEW_COST");
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [fileError, setFileError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const valid = (rows ?? []).filter((r) => r.input !== null);
  const invalid = (rows ?? []).filter((r) => r.input === null);

  const pick = async (file: File | undefined) => {
    setOutcome(null);
    if (!file) return;
    const built = buildImport(await file.text(), canViewCost);
    setFileError(built === "noHeader");
    setRows(built === "noHeader" ? null : built);
  };

  const run = async () => {
    const payload: ImportProductRow[] = [];
    for (const r of valid) {
      if (!r.input) continue;
      payload.push({
        line: r.line,
        input: r.input,
        category_name: r.categoryName ?? null,
        quantity: r.quantity,
      });
    }
    if (payload.length === 0) return;

    setBusy(true);
    setProgress({ done: 0, total: payload.length });
    const result: Outcome = { created: 0, updated: 0, failed: [] };
    const openingNote = t("import.openingNote");

    try {
      for (let i = 0; i < payload.length; i += IMPORT_BATCH_SIZE) {
        const chunk = payload.slice(i, i + IMPORT_BATCH_SIZE);
        try {
          const batchRes = await unwrap(commands.importProducts(chunk, openingNote));
          result.created += batchRes.created;
          result.updated += batchRes.updated;
          for (const f of batchRes.failed) {
            result.failed.push({ line: f.line, message: translateError(i18n.t, f.error) });
          }
        } catch (e) {
          const message =
            e instanceof CommandError ? translateError(i18n.t, e.error) : t("import.unknownError");
          for (const row of chunk) {
            result.failed.push({ line: row.line, message });
          }
        }
        setProgress({ done: Math.min(i + chunk.length, payload.length), total: payload.length });
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["catalog"] }),
        qc.invalidateQueries({ queryKey: ["batches"] }),
      ]);
    } finally {
      setBusy(false);
      setProgress(null);
      setOutcome(result);
      setRows(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {t("import.hint", { columns: IMPORT_COLUMNS.join(", ") })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="pos" variant="outline" onClick={downloadTemplate}>
          <Download aria-hidden />
          {t("import.template")}
        </Button>
        <Button type="button" size="pos" onClick={() => input.current?.click()} disabled={busy}>
          <FileUp aria-hidden />
          {t("import.choose")}
        </Button>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label={t("import.file")}
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </div>
      {fileError && (
        <p role="alert" className="text-sm text-destructive">
          {t("import.noHeader")}
        </p>
      )}
      {rows && (
        <div className="flex flex-col gap-3 rounded-xl border p-4">
          <p role="status">{t("import.summary", { valid: valid.length, invalid: invalid.length })}</p>
          {invalid.length > 0 && (
            <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto text-sm text-destructive">
              {invalid.map((r) => (
                <li key={r.line}>
                  {t("import.rowIssue", {
                    line: r.line,
                    issue: t(`import.issues.${r.issue ?? "nameMissing"}`),
                  })}
                </li>
              ))}
            </ul>
          )}
          <Button
            type="button"
            size="pos"
            className="self-start"
            disabled={valid.length === 0 || busy}
            onClick={() => void run()}
          >
            {t("import.run", { count: valid.length })}
          </Button>
          {busy && progress && (
            <div className="flex flex-col gap-1.5" role="status">
              <p className="text-xs font-medium text-muted-foreground">
                {t("import.progress", { done: progress.done, total: progress.total })}
              </p>
              <div
                role="progressbar"
                aria-label={t("import.progress", { done: progress.done, total: progress.total })}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round((progress.done / progress.total) * 100)}
                className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none"
                  style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}
      {outcome && (
        <div role="status" className="flex flex-col gap-1 rounded-xl border p-4">
          <p>
            {t("import.done", {
              created: outcome.created,
              updated: outcome.updated,
              failed: outcome.failed.length,
            })}
          </p>
          <ul className="text-sm text-destructive">
            {outcome.failed.map((f) => (
              <li key={f.line}>{t("import.rowIssue", { line: f.line, issue: f.message })}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
