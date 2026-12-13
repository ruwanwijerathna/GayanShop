import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "@/app/session";
import { commands, type AppError, type ImportProductsResult, type Perm } from "@/db/bindings";
import { ok, renderWithProviders, session } from "@/test/render";
import { ProductImportPanel } from "./ProductImportPanel";

vi.mock("@/db/bindings", () => ({
  commands: {
    importProducts: vi.fn(),
  },
}));

function As({ perms, children }: { perms: Perm[]; children: ReactNode }) {
  const { setSession } = useSession();
  useEffect(() => setSession(session({ permissions: perms })), [setSession, perms]);
  return <>{children}</>;
}

describe("ProductImportPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(commands.importProducts).mockImplementation((rows) =>
      ok({ created: rows.length, updated: 0, failed: [] }),
    );
  });

  it("bulk-imports products from CSV with category_name, cost, and opening quantity", async () => {
    renderWithProviders(
      <As perms={["PRODUCT_MANAGE", "VIEW_COST"]}>
        <ProductImportPanel />
      </As>,
    );

    const csvContent =
      "sku,barcode,name,name_si,category,price,default_cost,track_stock,on_hand,active\n" +
      "DSI,21000027,dsi,,DSI,3099.00,2603.00,yes,35,yes\n";

    const file = new File([csvContent], "products.csv", { type: "text/csv" });
    fireEvent.change(screen.getByLabelText(/CSV file/i), { target: { files: [file] } });

    expect(await screen.findByRole("status")).toHaveTextContent("1 row(s) ready");
    fireEvent.click(screen.getByRole("button", { name: /Import 1 product/i }));

    await waitFor(() =>
      expect(commands.importProducts).toHaveBeenCalledWith(
        [
          {
            line: 2,
            category_name: "DSI",
            quantity: 35,
            input: expect.objectContaining({
              name: "dsi",
              price: 309_900,
              default_cost: 260_300,
              sku: { mode: "manual", value: "DSI" },
              barcode: { mode: "manual", value: "21000027" },
              track_stock: true,
              is_active: true,
            }),
          },
        ],
        expect.any(String),
      ),
    );

    expect(
      await screen.findByText(/Imported 1 product\(s\), updated 0 product\(s\); 0 failed/),
    ).toBeInTheDocument();
  });

  it("shows a progress bar while bulk import is running and reports per-row failures", async () => {
    let resolveImport!: (
      value: { status: "ok"; data: ImportProductsResult } | { status: "error"; error: AppError },
    ) => void;
    vi.mocked(commands.importProducts).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveImport = resolve;
        }),
    );

    renderWithProviders(
      <As perms={["PRODUCT_MANAGE", "VIEW_COST"]}>
        <ProductImportPanel />
      </As>,
    );

    const csvContent =
      "sku,barcode,name,price\n" + "PEO525-S12,21000034,DSI,3099.00\n" + "PEO525-S1,21000041,DSI,3099.00\n";

    const file = new File([csvContent], "products.csv", { type: "text/csv" });
    fireEvent.change(screen.getByLabelText(/CSV file/i), { target: { files: [file] } });
    expect(await screen.findByRole("status")).toHaveTextContent("2 row(s) ready");

    fireEvent.click(screen.getByRole("button", { name: /Import 2 product/i }));

    const progress = await screen.findByRole("progressbar", { name: /Importing 0 of 2/i });
    expect(progress).toHaveAttribute("aria-valuenow", "0");

    resolveImport({
      status: "ok",
      data: {
        created: 1,
        updated: 0,
        failed: [
          {
            line: 3,
            error: { kind: "VALIDATION", code: "BARCODE_TAKEN", detail: "Barcode taken" },
          },
        ],
      },
    });

    expect(
      await screen.findByText(/Imported 1 product\(s\), updated 0 product\(s\); 1 failed/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Line 3:/)).toBeInTheDocument();
  });
});
