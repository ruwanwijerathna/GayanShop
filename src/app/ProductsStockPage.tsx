import { ArrowLeftRight, Eraser, FolderTree, MoreVertical, Scale } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Can } from "@/components/auth/Can";
import { OwnerPinDialog } from "@/components/auth/OwnerPinDialog";
import { ExportButton } from "@/components/export/ExportButton";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CommandError } from "@/db/client";
import { useCategories, useClearProductStock, useDeleteAllProducts, useProducts } from "@/db/hooks";
import { CategoriesDialog } from "@/features/products/CategoriesDialog";
import { StockPanel } from "@/features/inventory/StockPanel";
import { ProductImportPanel } from "@/features/products/ProductImportPanel";
import { ProductsScreen } from "@/features/products/ProductsScreen";
import { translateError } from "@/i18n";
import { hasPerm } from "@/lib/permissions";
import { useSession } from "./session";

type Drawer = "valuation" | "data";

/**
 * Products & Stock: the catalog with live on-hand counts. Page-wide tools sit behind the ⋮ beside the
 * title (categories dialog; stock valuation; export and import). Changing one product's stock
 * happens on its row (Restock / Adjust stock); adding or editing a product is the panel beside the list. Composed in
 * `src/app` because features never import each other.
 */
export function ProductsStockPage() {
  const { t, i18n } = useTranslation(["products", "app"]);
  const { session } = useSession();
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const [clearAllStockOpen, setClearAllStockOpen] = useState(false);
  const [deleteAllItems, setDeleteAllItems] = useState(false);
  const categories = useCategories();
  const products = useProducts();
  const clearStock = useClearProductStock();
  const deleteAllProducts = useDeleteAllProducts();
  const canManage = hasPerm(session, "PRODUCT_MANAGE");
  const canData = hasPerm(session, "DATA_EXPORT") || hasPerm(session, "PRODUCT_MANAGE");

  return (
    <section className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("app:nav.products")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        {/* Stock Valuation is open to everyone, so the tools menu always shows. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-pos"
              className="rounded-xl data-[state=open]:bg-accent"
              aria-label={t("tools.label")}
            >
              <MoreVertical aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canManage && (
              <DropdownMenuItem className="min-h-11" onSelect={() => setCategoriesOpen(true)}>
                <FolderTree aria-hidden />
                {t("categories.title")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem className="min-h-11" onSelect={() => setDrawer("valuation")}>
              <Scale aria-hidden />
              {t("tools.valuation")}
            </DropdownMenuItem>
            {canData && (
              <DropdownMenuItem className="min-h-11" onSelect={() => setDrawer("data")}>
                <ArrowLeftRight aria-hidden />
                {t("tools.data")}
              </DropdownMenuItem>
            )}
            {canManage && (
              <DropdownMenuItem
                className="min-h-11 text-amber-700 focus:text-amber-700 dark:text-amber-400"
                onSelect={() => {
                  setDeleteAllItems(false);
                  setClearAllStockOpen(true);
                }}
              >
                <Eraser aria-hidden />
                {t("clearAllStock")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <ProductsScreen />
      <Sheet open={drawer !== null} onOpenChange={(o) => !o && setDrawer(null)}>
        <SheetContent className="w-full gap-0 p-0 sm:max-w-2xl">
          <SheetHeader className="border-b bg-gradient-to-b from-muted/50 to-transparent px-6 py-5">
            <SheetTitle className="text-xl tracking-tight">
              {drawer === "data" ? t("tools.data") : t("tools.valuation")}
            </SheetTitle>
            <SheetDescription>
              {drawer === "data" ? t("tools.dataHint") : t("tools.valuationHint")}
            </SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {drawer === "valuation" && (
              <StockPanel sections={["valuation", "oversold"]} label={t("tools.valuation")} />
            )}
            {drawer === "data" && (
              <div className="flex flex-col gap-6">
                <section className="flex flex-col gap-3" aria-label={t("tools.export")}>
                  <h2 className="text-lg font-semibold">{t("tools.export")}</h2>
                  <p className="text-sm text-muted-foreground">{t("tools.exportHint")}</p>
                  <div className="self-start">
                    <ExportButton kind="products" period={{ kind: "all_time" }} />
                  </div>
                </section>
                <Can perm="PRODUCT_MANAGE">
                  <section className="flex flex-col gap-3 border-t pt-6" aria-label={t("tools.import")}>
                    <h2 className="text-lg font-semibold">{t("tools.import")}</h2>
                    <ProductImportPanel />
                  </section>
                </Can>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>
      <CategoriesDialog
        open={categoriesOpen}
        onOpenChange={setCategoriesOpen}
        categories={categories.data ?? []}
      />
      {clearAllStockOpen &&
        (() => {
          const isClearing = clearStock.isPending || deleteAllProducts.isPending;
          const finishDialog = () => {
            setClearAllStockOpen(false);
            setDeleteAllItems(false);
          };
          return (
            <OwnerPinDialog
              open
              title={t("clearAllStock")}
              description={deleteAllItems ? t("clearAllStockDeleteConfirm") : t("clearAllStockConfirm")}
              busy={isClearing}
              busyLabel={deleteAllItems ? t("clearAllStockDeleting") : t("clearAllStockClearing")}
              onSuccess={() => {
                const onError = (err: unknown) => {
                  finishDialog();
                  const msg = err instanceof CommandError ? translateError(i18n.t, err.error) : String(err);
                  toast.error(msg);
                };
                if (deleteAllItems) {
                  deleteAllProducts.mutate(undefined, {
                    onSuccess: (deletedCount) => {
                      finishDialog();
                      if (deletedCount === 0) {
                        toast.info(t("clearAllStockDeletedDone", { count: 0 }));
                      } else {
                        toast.success(t("clearAllStockDeletedDone", { count: deletedCount }));
                      }
                    },
                    onError,
                  });
                  return;
                }
                const allTrackedIds = (products.data ?? [])
                  .filter((p) => p.track_stock && p.on_hand !== 0)
                  .map((p) => p.id);
                if (allTrackedIds.length === 0) {
                  finishDialog();
                  toast.info(t("clearAllStockDone", { count: 0 }));
                  return;
                }
                clearStock.mutate(allTrackedIds, {
                  onSuccess: (clearedCount) => {
                    finishDialog();
                    toast.success(t("clearAllStockDone", { count: clearedCount }));
                  },
                  onError,
                });
              }}
              onCancel={finishDialog}
            >
              <div className="flex items-start justify-between gap-3 rounded-lg border border-border/70 bg-muted/30 p-3">
                <div className="flex flex-col gap-0.5">
                  <Label htmlFor="clear-all-delete-items" className="cursor-pointer text-sm font-medium">
                    {t("clearAllStockDeleteToggle")}
                  </Label>
                  <p className="text-xs text-muted-foreground">{t("clearAllStockDeleteHint")}</p>
                </div>
                <Switch
                  id="clear-all-delete-items"
                  checked={deleteAllItems}
                  disabled={isClearing}
                  onCheckedChange={setDeleteAllItems}
                />
              </div>
            </OwnerPinDialog>
          );
        })()}
    </section>
  );
}
