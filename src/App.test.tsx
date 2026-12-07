import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "@/db/bindings";
import { ok, openTab, renderWithProviders, session } from "@/test/render";
import App from "./App";

vi.mock("@/db/bindings", () => ({
  commands: {
    appStatus: vi.fn(),
    devicePreferences: vi.fn(() => ok({ default_language: "en", theme: "light", touch_mode: false })),
    listLoginStaff: vi.fn(() => ok([])),
    login: vi.fn(() => ok(null)),
    appInfo: vi.fn(() => ok({ app_version: "0.1.0", schema_version: 1, data_dir: "C:\\data" })),
    integrityCheck: vi.fn(() =>
      ok({
        quick_check: "ok",
        pending_orders: 0,
        unreversed_voids: 0,
        over_returned: 0,
        stale_sync_flag: false,
      }),
    ),
    auditPage: vi.fn(() => ok({ rows: [], next_cursor: null })),
    setUiLanguage: vi.fn(() => ok(null)),
    syncStatus: vi.fn(() =>
      ok({ state: "synced", pending: 0, dead: 0, last_success_at: null, last_error: null, chain_broken: [] }),
    ),
    syncBootstrap: vi.fn(() => ok({ pages: 2, rows: 700, permille: 1000, done: true })),
    restoreStatus: vi.fn(() => ok({ pending: null, modes: ["local"], device_code: "T01" })),
    logout: vi.fn(() => ok(null)),
    listProducts: vi.fn(() => ok([])),
    listCategories: vi.fn(() => ok([])),
    currentCashSession: vi.fn(() => ok(null)),
    businessToday: vi.fn(() => ok("2026-11-08")),
    expenseCategories: vi.fn(() => ok([])),
    expenseList: vi.fn(() =>
      ok({
        range: { from: "2026-11-01", to: "2026-11-30" },
        rows: [],
        by_category: [],
        total: 0,
        from_drawer: 0,
      }),
    ),
  },
}));

const status = vi.mocked(commands.appStatus);

// A redirect leaves its hash behind: every test starts on the default route.
beforeEach(() => {
  window.location.hash = "";
  vi.mocked(commands.integrityCheck).mockClear();
});

describe("App routing", () => {
  it("shows the restore recovery instead of the login while a restore is pending", async () => {
    status.mockImplementation(() =>
      ok({
        initialized: true,
        store_name: "GayanShop",
        device_code: "T01",
        session: null,
        bootstrap_pending: false,
        restore_pending: true,
      }),
    );
    renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "Finish the restore" })).toBeInTheDocument();
  });

  it("offers to finish an interrupted history pull before anyone can log in", async () => {
    status.mockImplementation(() =>
      ok({
        initialized: true,
        store_name: "GayanShop",
        device_code: "T02",
        session: null,
        bootstrap_pending: true,
        restore_pending: false,
      }),
    );
    renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "Finishing setup" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(commands.syncBootstrap).toHaveBeenCalledOnce());
  });

  it("starts the first-run wizard on a fresh counter", async () => {
    status.mockImplementation(() =>
      ok({
        initialized: false,
        store_name: null,
        device_code: null,
        session: null,
        bootstrap_pending: false,
        restore_pending: false,
      }),
    );
    renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "Set up this counter" })).toBeInTheDocument();
  });

  it("lets the wizard switch to Sinhala (the device default must not override it)", async () => {
    status.mockImplementation(() =>
      ok({
        initialized: false,
        store_name: null,
        device_code: null,
        session: null,
        bootstrap_pending: false,
        restore_pending: false,
      }),
    );
    renderWithProviders(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "සිංහල" }));
    expect(await screen.findByRole("button", { name: "ඉදිරියට" })).toBeInTheDocument();
  });

  it("asks for a login when nobody is logged in", async () => {
    status.mockImplementation(() =>
      ok({
        initialized: true,
        store_name: "GayanShop",
        device_code: "T01",
        session: null,
        bootstrap_pending: false,
        restore_pending: false,
      }),
    );
    renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "GayanShop" })).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toBeInTheDocument();
  });

  it("hides the audit log from a cashier (Rust still enforces AUDIT_VIEW)", async () => {
    status.mockImplementation(() =>
      ok({
        initialized: true,
        store_name: "GayanShop",
        device_code: "T01",
        session: session(),
        bootstrap_pending: false,
        restore_pending: false,
      }),
    );
    renderWithProviders(<App />);
    expect(await screen.findByRole("link", { name: "POS Terminal" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Audit log/ })).not.toBeInTheDocument();
  });

  it("shows the owner the counter dashboard, healthy", async () => {
    loggedIn({ staff_id: "owner", role_name: "Owner" });
    renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "Counter status" })).toBeInTheDocument();
    expect(await screen.findByText("Healthy")).toBeInTheDocument();
  });

  it("sends a cashier who opens the counter dashboard to the till instead", async () => {
    loggedIn();
    renderWithProviders(<App />);
    await waitFor(() => expect(window.location.hash).toBe("#/pos"));
    expect(screen.queryByRole("heading", { name: "Counter status" })).not.toBeInTheDocument();
    expect(commands.integrityCheck).not.toHaveBeenCalled();
  });

  it("sends a cashier who opens Cash to the till, and someone who can't sell to Products & Stock", async () => {
    window.location.hash = "#/cash";
    loggedIn();
    const first = renderWithProviders(<App />);
    await waitFor(() => expect(window.location.hash).toBe("#/pos"));
    first.unmount();
    window.location.hash = "#/cash";
    loggedIn({ staff_id: "stock", role_name: "Stock keeper", permissions: ["PRODUCT_MANAGE"] });
    renderWithProviders(<App />);
    await waitFor(() => expect(window.location.hash).toBe("#/products"));
  });

  it("opens Expenses for a Manager, and sends anyone without EXPENSE_MANAGE to where they start", async () => {
    window.location.hash = "#/expenses";
    loggedIn({ staff_id: "mgr", role_name: "Manager", permissions: ["SALE_CREATE", "EXPENSE_MANAGE"] });
    const first = renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "Expenses" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Expenses" })).toHaveAttribute("data-active", "true");
    expect(window.location.hash).toBe("#/expenses");
    first.unmount();
    window.location.hash = "#/expenses";
    loggedIn();
    renderWithProviders(<App />);
    await waitFor(() => expect(window.location.hash).toBe("#/pos"));
    expect(commands.expenseList).toHaveBeenCalledTimes(1);
  });

  it("lets the owner open Cash", async () => {
    window.location.hash = "#/cash";
    loggedIn({ staff_id: "owner", role_name: "Owner", permissions: ["CASH_SESSION_MANAGE"] });
    renderWithProviders(<App />);
    await screen.findByRole("link", { name: "Cash" });
    expect(window.location.hash).toBe("#/cash");
  });

  it("applies the owner's language and shows the Logs link to the owner", async () => {
    status.mockImplementation(() =>
      ok({
        initialized: true,
        bootstrap_pending: false,
        restore_pending: false,
        store_name: "GayanShop",
        device_code: "T01",
        session: session({
          staff_id: "owner",
          role_name: "Owner",
          permissions: ["AUDIT_VIEW"],
          ui_language: "si",
        }),
      }),
    );
    renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "කවුන්ටරයේ තත්ත්වය" })).toBeInTheDocument();
    // The Logs (audit) link is the Owner's alone, and reaches the Owner-only Logs page.
    expect(await screen.findByRole("link", { name: /විගණන සටහන/ })).toBeInTheDocument();
  });

  it("switches language live from Ctrl+Shift+L while logged in", async () => {
    status.mockImplementation(() =>
      ok({
        initialized: true,
        store_name: "GayanShop",
        device_code: "T01",
        session: session(),
        bootstrap_pending: false,
        restore_pending: false,
      }),
    );
    loggedIn({ staff_id: "owner", role_name: "Owner" });
    renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "Counter status" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "L", code: "KeyL", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("heading", { name: "කවුන්ටරයේ තත්ත්වය" })).toBeInTheDocument();
    expect(commands.setUiLanguage).toHaveBeenLastCalledWith("si");

    fireEvent.keyDown(window, { key: "L", code: "KeyL", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("heading", { name: "Counter status" })).toBeInTheDocument();
    expect(commands.setUiLanguage).toHaveBeenLastCalledWith("en");
  });

  it("gives an owner-tier Support user the counter dashboard and the Logs link", async () => {
    loggedIn({
      staff_id: "support",
      display_name: "Dev",
      role_name: "Support",
      permissions: ["AUDIT_VIEW", "SALE_CREATE", "CASH_SESSION_MANAGE"],
    });
    renderWithProviders(<App />);
    expect(await screen.findByRole("heading", { name: "Counter status" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Audit log" })).toBeInTheDocument();
  });

  it("treats Admin as a non-owner: no dashboard or Logs, and AUDIT_VIEW alone opens neither", async () => {
    loggedIn({
      staff_id: "admin",
      role_name: "Admin",
      permissions: ["SALE_CREATE", "EXPENSE_MANAGE", "AUDIT_VIEW"],
    });
    renderWithProviders(<App />);
    // The home dashboard and the Logs link are owner-tier only, so an Admin holding AUDIT_VIEW still can't reach them.
    await waitFor(() => expect(window.location.hash).toBe("#/pos"));
    expect(screen.queryByRole("link", { name: "Audit log" })).not.toBeInTheDocument();
  });

  it("a user switch lands the next user on their own home, inheriting none of the last user's screen", async () => {
    let current: ReturnType<typeof session> | null = session({
      staff_id: "owner",
      display_name: "Gayan",
      role_name: "Owner",
      permissions: ["CASH_SESSION_MANAGE"],
    });
    const cashier = session({ staff_id: "nimal", display_name: "Nimal", role_name: "Cashier" });
    status.mockImplementation(() =>
      ok({
        initialized: true,
        store_name: "GayanShop",
        device_code: "T01",
        session: current,
        bootstrap_pending: false,
        restore_pending: false,
      }),
    );
    vi.mocked(commands.logout).mockImplementation(() => {
      current = null;
      return ok(null);
    });
    vi.mocked(commands.listLoginStaff).mockImplementation(() =>
      ok([{ id: "nimal", display_name: "Nimal", role_name: "Cashier" }]),
    );
    // Signing in as Nimal flips the session Rust reports.
    vi.mocked(commands.login).mockImplementation(() => {
      current = cashier;
      return ok(cashier);
    });

    window.location.hash = "#/cash";
    renderWithProviders(<App />);
    await screen.findByRole("link", { name: "Cash" }); // Owner is on their Cash screen.
    expect(window.location.hash).toBe("#/cash");
    const statusCallsBeforeSwitch = status.mock.calls.length;

    // Owner locks the till.
    const trigger = await screen.findByRole("button", { name: "Gayan" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Lock/ }));

    // The route is wiped the moment the session ends — the next user never starts on #/cash.
    const user = await screen.findByLabelText("Username");
    await waitFor(() => expect(window.location.hash).toBe(""));

    // Nimal (a cashier) signs in.
    fireEvent.change(user, { target: { value: "Nimal" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "1234" } });
    const signIn = await screen.findByRole("button", { name: "Sign In" });
    await waitFor(() => expect(signIn).toBeEnabled()); // the staff list must load before submit is allowed
    fireEvent.click(signIn);
    await waitFor(() => expect(commands.login).toHaveBeenCalledWith("nimal", "1234"));

    // Nimal lands on their own home (the till), with no trace of the Owner's Cash screen or Cash nav.
    await waitFor(() => expect(window.location.hash).toBe("#/pos"));
    expect(screen.queryByRole("link", { name: "Cash" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Counter status" })).not.toBeInTheDocument();
    // The cache was dropped on the switch, so every query refetched rather than serving the Owner's data.
    expect(status.mock.calls.length).toBeGreaterThan(statusCallsBeforeSwitch);
  });
});

function loggedIn(overrides: Parameters<typeof session>[0] = {}) {
  status.mockImplementation(() =>
    ok({
      initialized: true,
      store_name: "GayanShop",
      device_code: "T01",
      session: session(overrides),
      bootstrap_pending: false,
      restore_pending: false,
    }),
  );
}

describe("App sidebar", () => {
  it("groups the owner's navigation into Sales, Catalog, Management and System", async () => {
    loggedIn({
      staff_id: "owner",
      display_name: "Gayan",
      role_name: "Owner",
      permissions: [
        "SALE_CREATE",
        "REPORT_SALES",
        "CUSTOMER_VIEW",
        "BATCH_MANAGE",
        "STOCK_ADJUST",
        "QUICK_SALE_PROMOTE",
        "EXPENSE_MANAGE",
        "AUDIT_VIEW",
        "USER_MANAGE",
        "SETTINGS_MANAGE",
      ],
    });
    renderWithProviders(<App />);
    const groups: [string, string[]][] = [
      ["Sales & Counter", ["Counter", "POS Terminal", "Bills", "Cash", "Customers"]],
      ["Catalog & Stock", ["Products & Stock", "Unlisted Items"]],
      ["Management & Reports", ["Reports", "Expenses", "Staff", "Audit log"]],
    ];
    for (const [label, links] of groups) {
      const heading = await screen.findByText(label);
      const group = heading.closest("[data-sidebar=group]");
      expect(group).not.toBeNull();
      const names = within(group as HTMLElement)
        .getAllByRole("link")
        .map((a) => a.getAttribute("aria-label"));
      expect(names).toEqual(links);
    }
    expect(screen.queryByText("System")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Counter" })).toHaveAttribute("data-active", "true");
    expect(screen.getByRole("link", { name: "Bills" })).toHaveAttribute("data-active", "false");
    expect(screen.getByRole("button", { name: "Gayan" })).toBeInTheDocument();
    expect(screen.getAllByText("T01").length).toBeGreaterThan(0);
  });

  it("hides links, and a whole group, a cashier can't open", async () => {
    loggedIn();
    renderWithProviders(<App />);
    expect(await screen.findByRole("link", { name: "POS Terminal" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Products & Stock" })).toBeInTheDocument();
    // Counter and Cash are the Owner's alone, whatever the role's permissions (a Cashier holds CASH_SESSION_MANAGE).
    for (const hidden of [
      "Counter",
      "Cash",
      "Bills",
      "Customers",
      "Reports",
      "Expenses",
      "Audit log",
      "Staff",
      "Settings",
      "Stock",
    ]) {
      expect(screen.queryByRole("link", { name: hidden })).not.toBeInTheDocument();
    }
    expect(screen.queryByText("Management & Reports")).not.toBeInTheDocument();
    expect(screen.queryByText("System")).not.toBeInTheDocument();
  });

  it("collapses to icons and expands again from the header button", async () => {
    loggedIn();
    renderWithProviders(<App />);
    // jsdom's window is 1024 px wide: the 1024 baseline starts collapsed.
    const toggle = await screen.findByRole("button", { name: "Expand sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(await screen.findByRole("button", { name: "Collapse sidebar" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("locks from the sidebar footer user menu", async () => {
    loggedIn();
    renderWithProviders(<App />);
    const trigger = await screen.findByRole("button", { name: "Nimal" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Lock/ }));
    await waitFor(() => expect(commands.logout).toHaveBeenCalled());
  });

  it("navigates to settings from the sidebar footer user menu and shows appearance settings", async () => {
    loggedIn({
      staff_id: "owner",
      display_name: "Gayan",
      role_name: "Owner",
      permissions: ["SETTINGS_MANAGE"],
    });
    renderWithProviders(<App />);
    const trigger = await screen.findByRole("button", { name: "Gayan" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Settings" }));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
    openTab(await screen.findByRole("tab", { name: "General" }));
    expect(await screen.findByRole("heading", { name: "Appearance & Language" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "සිං" })).toBeInTheDocument();
  });
});

describe("Products & Stock", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  const OWNER_PERMS = ["SALE_CREATE", "REPORT_FINANCIAL", "PRODUCT_MANAGE"] as const;

  const openTools = async () => {
    fireEvent.keyDown(await screen.findByRole("button", { name: "Products & Stock tools" }), {
      key: "Enter",
    });
  };

  it("shows only the catalog (no tabs) with a tools menu beside the title", async () => {
    loggedIn({ staff_id: "owner", role_name: "Owner", permissions: [...OWNER_PERMS, "DATA_EXPORT"] });
    renderWithProviders(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "Products & Stock" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Products & Stock" })).toBeInTheDocument();
    expect(await screen.findByRole("grid", { name: "Products" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Stock Adjustments" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Stock Valuation" })).not.toBeInTheDocument();
    await openTools();
    expect((await screen.findAllByRole("menuitem")).map((x) => x.textContent)).toEqual([
      "Categories",
      "Stock Valuation",
      "Export & Import",
      "Clear all stock",
    ]);
  });

  it("opens stock valuation in a drawer", async () => {
    loggedIn({ staff_id: "owner", role_name: "Owner", permissions: [...OWNER_PERMS] });
    renderWithProviders(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "Products & Stock" }));
    await openTools();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stock Valuation" }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByRole("heading", { name: "Stock Valuation" })).toBeInTheDocument();
    expect(await within(drawer).findByLabelText("As of (business date)")).toBeInTheDocument();
  });

  it("opens export and import in a drawer for someone who may manage products", async () => {
    loggedIn({ staff_id: "owner", role_name: "Owner", permissions: [...OWNER_PERMS, "DATA_EXPORT"] });
    renderWithProviders(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "Products & Stock" }));
    await openTools();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export & Import" }));
    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByRole("button", { name: "Export products" })).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Choose CSV file" })).toBeInTheDocument();
  });

  it("ignores retired ?tab= links and redirects /inventory to the catalog", async () => {
    window.location.hash = "#/products?tab=valuation";
    loggedIn({ staff_id: "owner", role_name: "Owner", permissions: [...OWNER_PERMS] });
    const first = renderWithProviders(<App />);
    expect(await screen.findByRole("grid", { name: "Products" })).toBeInTheDocument();
    first.unmount();
    window.location.hash = "#/inventory";
    renderWithProviders(<App />);
    expect(await screen.findByRole("grid", { name: "Products" })).toBeInTheDocument();
    await waitFor(() => expect(window.location.hash).toContain("#/products"));
  });

  it("gives a cashier the full stock valuation and nothing else from the tools menu", async () => {
    loggedIn();
    renderWithProviders(<App />);
    fireEvent.click(await screen.findByRole("link", { name: "Products & Stock" }));
    expect(await screen.findByRole("grid", { name: "Products" })).toBeInTheDocument();
    await openTools();
    expect((await screen.findAllByRole("menuitem")).map((x) => x.textContent)).toEqual(["Stock Valuation"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Stock Valuation" }));
    const drawer = await screen.findByRole("dialog");
    expect(await within(drawer).findByLabelText("As of (business date)")).toBeInTheDocument();
    // No oversold-layers tab: that one still needs REPORT_FINANCIAL.
    expect(within(drawer).queryByRole("tab")).not.toBeInTheDocument();
  });
});
