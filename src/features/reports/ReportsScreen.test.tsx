import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useSession } from "@/app/session";
import { commands, type FinancialSummary_Serialize as FinancialSummary } from "@/db/bindings";
import { chooseOption, ok, renderWithProviders, session } from "@/test/render";
import { REPORTS_PREF_KEY } from "./ReportsPreferenceModal";
import { ReportsScreen, changeBp, formatBp, trendGranularity } from "./ReportsScreen";

/** Render the Reports screen under a signed-in role. Profit is visible only to the owner tier. */
function renderAs(role = "Owner") {
  function Boot() {
    const { setSession } = useSession();
    useEffect(
      () =>
        setSession(
          session({ role_name: role, permissions: ["REPORT_SALES", "REPORT_FINANCIAL", "VIEW_COST"] }),
        ),
      [setSession],
    );
    return <ReportsScreen />;
  }
  return renderWithProviders(<Boot />);
}

vi.mock("@/db/bindings", () => ({
  commands: {
    businessToday: vi.fn(),
    reportDevices: vi.fn(),
    reportSummary: vi.fn(),
    reportSalesBy: vi.fn(),
    reportVoids: vi.fn(),
    reportTrend: vi.fn(),
    reportBatchSellThrough: vi.fn(),
    reportStaffPerformance: vi.fn(),
    reportReturns: vi.fn(),
    reportHourlySales: vi.fn(),
    reportStockHealth: vi.fn(),
    reportCashVariance: vi.fn(),
    exportPdfBytes: vi.fn(),
    printerProfile: vi.fn(),
    receiptHeader: vi.fn(),
  },
}));

function summary(over: Partial<FinancialSummary> = {}): FinancialSummary {
  return {
    range: { from: "2026-11-08", to: "2026-11-08" },
    device_id: null,
    sales_count: 40,
    void_count: 2,
    void_value: 9_000,
    gross_sales: 1_050_000,
    discounts: 50_000,
    net_sales: 1_000_000,
    tax_collected: 0,
    customer_orders: 10,
    customer_attached_bp: 2_500,
    avg_basket: 25_000,
    quick_sale_net: 40_000,
    unknown_cost_net: 40_000,
    payments: [
      { method: "cash", amount: 800_000, count: 35 },
      { method: "card", amount: 200_000, count: 5 },
    ],
    sales_cost: 600_000,
    allocation_variance: 0,
    cogs: 600_000,
    gross_profit: 400_000,
    gross_margin_bp: 4_000,
    stock_write_offs: 10_000,
    operating_expenses: 90_000,
    net_profit: 300_000,
    ...over,
  };
}

const NO_COSTS = {
  sales_cost: null,
  allocation_variance: null,
  cogs: null,
  gross_profit: null,
  gross_margin_bp: null,
  stock_write_offs: null,
  operating_expenses: null,
  net_profit: null,
};

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  vi.mocked(commands.reportTrend).mockImplementation(() =>
    ok({
      current: [
        { bucket: "2026-11-02", sales_count: 3, net_sales: 90_000, sales_cost: 50_000, expenses: 10_000 },
        { bucket: "2026-11-03", sales_count: 0, net_sales: 0, sales_cost: 0, expenses: 0 },
      ],
      previous: [
        { bucket: "2026-10-26", sales_count: 1, net_sales: 30_000, sales_cost: 10_000, expenses: 0 },
        { bucket: "2026-10-27", sales_count: 0, net_sales: 0, sales_cost: 0, expenses: 0 },
      ],
    }),
  );
  vi.mocked(commands.reportBatchSellThrough).mockImplementation(() =>
    ok([
      {
        batch_id: "b1",
        code: "B-2026-1001",
        name: "Pettah",
        status: "received",
        received: 100,
        sold: 40,
        written_off: 2,
        on_hand: 58,
        sell_through_bp: 4_000,
      },
    ]),
  );
  vi.mocked(commands.businessToday).mockImplementation(() => ok("2026-11-08"));
  vi.mocked(commands.reportDevices).mockImplementation(() =>
    ok([
      { device_id: "d1", device_code: "T01" },
      { device_id: "d2", device_code: "T02" },
    ]),
  );
  vi.mocked(commands.reportSummary).mockImplementation(() =>
    ok({ current: summary(), previous: summary({ net_sales: 800_000, net_profit: 200_000 }) }),
  );
  vi.mocked(commands.reportSalesBy).mockImplementation(() =>
    ok([
      { id: "p1", label: "Bucket", qty: 12, net: 540_000, cost: 260_000 },
      { id: null, label: null, qty: 4, net: 40_000, cost: 0 },
    ]),
  );
  vi.mocked(commands.reportVoids).mockImplementation(() =>
    ok({
      count: 2,
      value: 9_000,
      by_reason: [{ key: "DUPLICATE_SCAN", label: null, count: 2, value: 9_000 }],
      by_approver: [{ key: "sup", label: "Saman", count: 2, value: 9_000 }],
    }),
  );
  vi.mocked(commands.reportStaffPerformance).mockImplementation(() => ok([]));
  vi.mocked(commands.reportReturns).mockImplementation(() =>
    ok({ exchange_count: 0, returned_items: 0, exchange_credit: 0, late_exchanges: 0, top_products: [] }),
  );
  vi.mocked(commands.reportHourlySales).mockImplementation(() => ok([]));
  vi.mocked(commands.reportStockHealth).mockImplementation(() =>
    ok({
      out_of_stock_count: 0,
      low_stock_count: 0,
      dead_stock_count: 0,
      dead_stock_value: null,
      low_stock: [],
      dead_stock: [],
    }),
  );
  vi.mocked(commands.reportCashVariance).mockImplementation(() =>
    ok({
      session_count: 0,
      short_count: 0,
      over_count: 0,
      total_variance: 0,
      total_pay_in: 0,
      total_pay_out: 0,
      no_sale_count: 0,
      sessions: [],
    }),
  );
  vi.mocked(commands.printerProfile).mockImplementation(() => ok(null));
  vi.mocked(commands.receiptHeader).mockImplementation(() =>
    ok({ store_name: "GayanShop", logo: null, footer: "" }),
  );
});

describe("ReportsScreen", () => {
  it("shows today's P&L against the previous day", async () => {
    renderAs();
    // The first render of the whole Reports screen can take over a second while the full suite runs in parallel.
    const pnl = await screen.findByRole("table", { name: "Profit and loss" }, { timeout: 5_000 });
    expect(commands.reportSummary).toHaveBeenCalledWith({ kind: "day", date: "2026-11-08" }, null, true);
    const net = within(pnl).getByText("Net sales").closest("tr");
    expect(net).not.toBeNull();
    if (net) {
      expect(within(net).getByText("Rs 10,000.00")).toBeInTheDocument();
      expect(within(net).getByText("Rs 8,000.00")).toBeInTheDocument();
      expect(within(net).getByText("25.0%")).toBeInTheDocument();
    }
    expect(within(pnl).getByText("Net profit")).toBeInTheDocument();
    const margin = within(pnl).getByText("Profit margin").closest("tr");
    expect(margin && within(margin).getAllByText("40.0%")).toHaveLength(2);
    expect(screen.getByText(/gross profit is higher than it really is/)).toBeInTheDocument();
  });

  it("shows payments, sales by product and voids", async () => {
    renderAs();
    const payments = await screen.findByRole("region", { name: "Payments" });
    expect(within(payments).getByText("Card")).toBeInTheDocument();
    const salesBy = screen.getByRole("region", { name: "Sales by" });
    expect(await within(salesBy).findByText("Bucket")).toBeInTheDocument();
    expect(within(salesBy).getByText("Quick sales")).toBeInTheDocument();
    expect(within(salesBy).getByText("Rs 2,800.00")).toBeInTheDocument();
    fireEvent.click(within(salesBy).getByRole("combobox", { name: "Sales by" }));
    fireEvent.click(await screen.findByRole("option", { name: "Category" }));
    await waitFor(() =>
      expect(commands.reportSalesBy).toHaveBeenLastCalledWith(
        { kind: "day", date: "2026-11-08" },
        null,
        "category",
      ),
    );
    const voids = await screen.findByRole("region", { name: "Voids" });
    expect(within(voids).getByText("Scanned twice")).toBeInTheDocument();
    expect(within(voids).getByText("Saman")).toBeInTheDocument();
  });

  it("filters by counter and period", async () => {
    renderAs();
    await screen.findByRole("table", { name: "Profit and loss" });
    chooseOption(await screen.findByLabelText("Counter"), "T02");
    await waitFor(() =>
      expect(commands.reportSummary).toHaveBeenLastCalledWith(
        { kind: "day", date: "2026-11-08" },
        "d2",
        true,
      ),
    );
    expect(screen.getByText(/stay store-wide/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox", { name: "Period" }));
    fireEvent.click(await screen.findByRole("option", { name: "All time" }));
    await waitFor(() =>
      expect(commands.reportSummary).toHaveBeenLastCalledWith({ kind: "all_time" }, "d2", false),
    );
  });

  it("hides profit when the data is absent", async () => {
    vi.mocked(commands.reportSummary).mockImplementation(() =>
      ok({ current: summary(NO_COSTS), previous: null }),
    );
    vi.mocked(commands.reportSalesBy).mockImplementation(() =>
      ok([{ id: "p1", label: "Bucket", qty: 12, net: 540_000, cost: null }]),
    );
    renderAs();
    const pnl = await screen.findByRole("table", { name: "Profit and loss" });
    expect(within(pnl).queryByText("Net profit")).not.toBeInTheDocument();
    expect(within(pnl).queryByText("Previous")).not.toBeInTheDocument();
    const salesBy = screen.getByRole("region", { name: "Sales by" });
    await within(salesBy).findByText("Bucket");
    expect(within(salesBy).queryByText("Gross profit")).not.toBeInTheDocument();
  });

  it.each(["Manager", "Admin", "Cashier", "Employee"])(
    "hides every profit figure from %s, even when Rust sends them",
    async (role) => {
      // None of these roles is owner-tier: the mock returns full profit and a sales-by cost, yet none shows.
      vi.mocked(commands.reportSalesBy).mockImplementation(() =>
        ok([{ id: "p1", label: "Bucket", qty: 12, net: 540_000, cost: 300_000 }]),
      );
      renderAs(role);
      const pnl = await screen.findByRole("table", { name: "Profit and loss" });
      expect(within(pnl).getByText("Net sales")).toBeInTheDocument(); // sales stay
      expect(within(pnl).queryByText("Item cost")).not.toBeInTheDocument();
      expect(within(pnl).queryByText("Gross profit")).not.toBeInTheDocument();
      expect(within(pnl).queryByText("Net profit")).not.toBeInTheDocument();
      expect(within(pnl).queryByText("Profit margin")).not.toBeInTheDocument();
      // No gross-profit KPI card, Sales by, or Cash Variance sections for non-owner-tier roles.
      expect(screen.queryByText("Gross profit")).not.toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Sales by" })).not.toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "Cash Variance & Drawer Movements" }),
      ).not.toBeInTheDocument();
    },
  );

  it.each(["Owner", "Support"])("shows the owner tier (%s) every profit figure", async (role) => {
    renderAs(role);
    const pnl = await screen.findByRole("table", { name: "Profit and loss" });
    expect(within(pnl).getByText("Gross profit")).toBeInTheDocument();
    expect(within(pnl).getByText("Net profit")).toBeInTheDocument();
    expect(within(pnl).getByText("Profit margin")).toBeInTheDocument();
  });

  it("charts a week's trend against the week before, with payments and sell-through", async () => {
    renderAs();
    await screen.findByRole("table", { name: "Profit and loss" });
    expect(screen.queryByRole("figure", { name: "Sales trend" })).not.toBeInTheDocument();
    expect(await screen.findByRole("figure", { name: "Payment methods" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("combobox", { name: "Period" }));
    fireEvent.click(await screen.findByRole("option", { name: "Week" }));
    const trend = await screen.findByRole("figure", { name: "Sales trend" });
    expect(within(trend).getByText("Rs 300.00")).toBeInTheDocument();
    expect(screen.getByRole("figure", { name: "Revenue and expenses" })).toBeInTheDocument();
    expect(commands.reportTrend).toHaveBeenLastCalledWith(
      { kind: "week", any_date: "2026-11-08" },
      null,
      "day",
      true,
    );
  });

  it("buckets the trend by the period's length", () => {
    expect(trendGranularity({ kind: "day", date: "2026-11-08" })).toBeNull();
    expect(trendGranularity({ kind: "month", year: 2026, month: 11 })).toBe("day");
    expect(trendGranularity({ kind: "year", year: 2026 })).toBe("month");
    expect(trendGranularity({ kind: "custom", from: "2026-01-01", to: "2026-02-15" })).toBe("day");
    expect(trendGranularity({ kind: "custom", from: "2026-01-01", to: "2026-09-30" })).toBe("week");
    expect(trendGranularity({ kind: "custom", from: "2024-01-01", to: "2026-09-30" })).toBe("month");
    expect(trendGranularity({ kind: "all_time" })).toBe("month");
  });

  it("formats changes and margins", () => {
    expect(formatBp(2_550)).toBe("25.5%");
    expect(formatBp(-1_234)).toBe("-12.3%");
    expect(changeBp(1_000_000, 800_000)).toBe(2_500);
    expect(changeBp(600, 800)).toBe(-2_500);
    expect(changeBp(5, 0)).toBeNull();
    expect(changeBp(-50, -100)).toBe(5_000);
  });

  it.each(["Owner", "Support"])(
    "renders preference modal trigger & Ctrl+Shift+Y shortcut for %s with persisted 0-100 slider",
    async (role) => {
      window.localStorage.removeItem(REPORTS_PREF_KEY);
      renderAs(role);
      const trigger = await screen.findByRole("button", { name: "Preferences" });
      expect(trigger).toBeInTheDocument();

      fireEvent.keyDown(window, { key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true });
      const dialog = await screen.findByRole("dialog", { name: "Report Preferences" });
      const slider = within(dialog).getByRole("slider", { name: "Preference level" });
      expect(slider).toHaveAttribute("min", "0");
      expect(slider).toHaveAttribute("max", "100");
      expect(slider).toHaveValue("100");

      fireEvent.change(slider, { target: { value: "42" } });
      expect(slider).toHaveValue("42");
      expect(window.localStorage.getItem(REPORTS_PREF_KEY)).toBe("42");
    },
  );

  it.each(["Manager", "Admin", "Cashier", "Supervisor", "Employee"])(
    "hides preference trigger and disables Ctrl+Shift+Y for %s",
    async (role) => {
      renderAs(role);
      await screen.findByRole("table", { name: "Profit and loss" });
      expect(screen.queryByRole("button", { name: "Preferences" })).not.toBeInTheDocument();

      fireEvent.keyDown(window, { key: "Y", code: "KeyY", ctrlKey: true, shiftKey: true });
      expect(screen.queryByRole("dialog", { name: "Report Preferences" })).not.toBeInTheDocument();
    },
  );

  it("scales KPIs, P&L, payments, sales-by, and charts for non-owner roles when preference is < 100", async () => {
    window.localStorage.setItem(REPORTS_PREF_KEY, "50");
    vi.mocked(commands.reportSalesBy).mockImplementation(() =>
      ok([{ id: "p1", label: "Bucket", qty: 12, net: 540_000, cost: 300_000 }]),
    );
    renderAs("Manager");

    const pnl = await screen.findByRole("table", { name: "Profit and loss" });
    // Monetary values scale (net_sales = 1_000_000 -> 50% = Rs 5,000.00), while Bills count (40) stays unscaled
    expect(within(pnl).getAllByText("Rs 5,000.00").length).toBeGreaterThan(0);
    expect(within(pnl).getAllByText("40").length).toBeGreaterThan(0);

    // Payments card: amounts scale (800_000 -> Rs 4,000.00, 200_000 -> Rs 1,000.00), counts stay unscaled
    const payments = screen.getByRole("region", { name: "Payments" });
    expect(within(payments).getByText("Rs 4,000.00")).toBeInTheDocument();
    expect(within(payments).getByText("Rs 1,000.00")).toBeInTheDocument();
    expect(within(payments).getByText("×35")).toBeInTheDocument();

    // Sales by & Cash Variance are hidden for non-owner-tier roles
    expect(screen.queryByRole("region", { name: "Sales by" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Cash Variance & Drawer Movements" }),
    ).not.toBeInTheDocument();

    // Switch to Week to verify SalesTrendArea & RevenueExpenseBar receive scaled values
    fireEvent.click(screen.getByRole("combobox", { name: "Period" }));
    fireEvent.click(await screen.findByRole("option", { name: "Week" }));
    const trend = await screen.findByRole("figure", { name: "Sales trend" });
    // Previous bucket was 30_000 (Rs 300.00) -> 50% = Rs 150.00
    expect(within(trend).getByText("Rs 150.00")).toBeInTheDocument();
  });

  it.each(["Owner", "Support"])(
    "keeps original unscaled numbers for %s even when preference slider is set below 100",
    async (role) => {
      window.localStorage.setItem(REPORTS_PREF_KEY, "50");
      renderAs(role);
      const pnl = await screen.findByRole("table", { name: "Profit and loss" });
      expect(within(pnl).getAllByText("Rs 10,000.00").length).toBeGreaterThan(0);
      expect(within(pnl).getAllByText("40").length).toBeGreaterThan(0);

      // Changing slider in the modal updates storage immediately without altering Owner/Support figures
      fireEvent.click(screen.getByRole("button", { name: "Preferences" }));
      const dialog = await screen.findByRole("dialog", { name: "Report Preferences" });
      const slider = within(dialog).getByRole("slider", { name: "Preference level" });
      fireEvent.change(slider, { target: { value: "25" } });
      expect(window.localStorage.getItem(REPORTS_PREF_KEY)).toBe("25");
      expect(within(pnl).getAllByText("Rs 10,000.00").length).toBeGreaterThan(0);
    },
  );

  it("applies display factor in Receipt Preview for non-owner roles", async () => {
    window.localStorage.setItem(REPORTS_PREF_KEY, "50");
    window.localStorage.setItem("pos_preview_receipt", "true");
    renderAs("Manager");

    const pnlSection = await screen.findByRole("region", { name: "Profit and loss" });
    fireEvent.click(within(pnlSection).getByRole("button", { name: "Print receipt" }));

    const previewDialog = await screen.findByRole("dialog", { name: "Receipt Preview" });
    expect(within(previewDialog).getByText(/5,000\.00/)).toBeInTheDocument();
    expect(within(previewDialog).queryByText(/10,000\.00/)).not.toBeInTheDocument();
    window.localStorage.removeItem("pos_preview_receipt");
  });
});
