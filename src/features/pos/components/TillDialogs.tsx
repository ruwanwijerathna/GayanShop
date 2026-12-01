import { useTranslation } from "react-i18next";
import { Kbd } from "@/components/common/Kbd";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { HeldCart_Serialize as HeldCart } from "@/db/bindings";
import { useHeldCarts } from "@/db/hooks";
import { formatMoney } from "@/lib/money";
import { SHORTCUT_LABELS, type PosAction } from "../lib/shortcuts";
import { parsePayload, previewTotals } from "../store/cart.store";

/** F11: the held sales on this counter, newest first. */
export function HeldSalesDialog(props: {
  onRecall: (cart: HeldCart) => void;
  onClose: () => void;
  /** The cart in progress will be held first. */
  swapping: boolean;
}) {
  const { t } = useTranslation("pos");
  const held = useHeldCarts(true);
  const carts = held.data ?? [];
  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("recall.title")}</DialogTitle>
          <DialogDescription>{props.swapping ? t("recall.swap") : t("recall.title")}</DialogDescription>
        </DialogHeader>
        {carts.length === 0 ? (
          <p className="text-base text-muted-foreground">{t("recall.empty")}</p>
        ) : (
          <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto">
            {carts.map((c) => {
              const p = parsePayload(c.payload);
              const total = p ? (previewTotals(p)?.grand_total ?? 0) : 0;
              return (
                <li key={c.id} className="flex min-h-12 items-center gap-3 rounded-md border px-3 py-2">
                  <div className="flex flex-1 flex-col">
                    <span className="text-base font-medium">
                      {c.label ?? t("hold.label", { time: new Date(c.created_at).toLocaleTimeString() })}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {t("recall.lines", { count: p?.lines.length ?? 0, total: formatMoney(total) })}
                    </span>
                  </div>
                  <Button type="button" size="pos" disabled={!p} onClick={() => props.onRecall(c)}>
                    {t("recall.take")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

const FUNCTION_ACTIONS: Exclude<PosAction, "phone">[] = [
  "help",
  "quickSale",
  "search",
  "lineDiscount",
  "billDiscount",
  "hold",
  "pay",
  "void",
  "recall",
  "exchange",
  "cancel",
];

function ShortcutRow({ keys, label }: { keys: React.ReactNode; label: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0">
      <dt className="text-sm text-foreground">{label}</dt>
      <dd className="flex shrink-0 items-center gap-1">{keys}</dd>
    </div>
  );
}

/** F1: every till shortcut. */
export function HelpDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("pos");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader className="border-b border-border/60 pb-3">
          <DialogTitle>{t("help.title")}</DialogTitle>
          <DialogDescription className="sr-only">{t("help.title")}</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-4 pt-1 md:grid-cols-2">
          {/* Left column: Function keys */}
          <section className="flex flex-col gap-3 rounded-xl border border-border/60 bg-muted/20 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t("help.sectionFunction", { defaultValue: "Function Keys (press again to close)" })}
            </h3>
            <dl className="divide-y divide-border/40">
              {FUNCTION_ACTIONS.map((a) => (
                <ShortcutRow
                  key={a}
                  keys={<Kbd>{SHORTCUT_LABELS[a]}</Kbd>}
                  label={t(`help.keys.${a}`)}
                />
              ))}
            </dl>
          </section>

          {/* Right column: Cart Navigation & System */}
          <div className="flex flex-col gap-4">
            <section className="flex flex-col gap-3 rounded-xl border border-border/60 bg-muted/20 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("help.sectionCart", { defaultValue: "Cart Navigation & Actions" })}
              </h3>
              <dl className="divide-y divide-border/40">
                <ShortcutRow
                  keys={
                    <>
                      <Kbd>↑</Kbd>
                      <Kbd>↓</Kbd>
                    </>
                  }
                  label={t("help.cartKeys.nav", {
                    defaultValue: "Navigate cart items (or search results)",
                  })}
                />
                <ShortcutRow
                  keys={<Kbd>Delete</Kbd>}
                  label={t("help.cartKeys.delete", {
                    defaultValue: "Remove selected item from cart",
                  })}
                />
                <ShortcutRow
                  keys={<Kbd>Ctrl+→</Kbd>}
                  label={t("help.cartKeys.qtyIncrease", {
                    defaultValue: "Increase selected item quantity (+1)",
                  })}
                />
                <ShortcutRow
                  keys={<Kbd>Ctrl+←</Kbd>}
                  label={t("help.cartKeys.qtyDecrease", {
                    defaultValue: "Decrease selected item quantity (-1)",
                  })}
                />
              </dl>
            </section>

            <section className="flex flex-col gap-3 rounded-xl border border-border/60 bg-muted/20 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {t("help.sectionSystem", { defaultValue: "System" })}
              </h3>
              <dl className="divide-y divide-border/40">
                <ShortcutRow keys={<Kbd>Ctrl+L</Kbd>} label={t("help.lock")} />
                <ShortcutRow keys={<Kbd>Ctrl+Shift+L</Kbd>} label={t("help.language")} />
              </dl>
            </section>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
