import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { useSession } from "@/app/session";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  commands,
  type CashSession_Serialize as CashSession,
  type ExpenseCategory,
  type ExpenseList_Serialize as ExpenseList,
  type ExpenseRow_Serialize as ExpenseRow,
} from "@/db/bindings";
import { chooseOption, optionNames, err, ok, renderWithProviders, session } from "@/test/render";
import { ExpensesScreen } from "./ExpensesScreen";

vi.mock("@/db/bindings", () => ({
  commands: {
    businessToday: vi.fn(),
    currentCashSession: vi.fn(),
    expenseCategories: vi.fn(),
    expenseList: vi.fn(),
    saveExpenseCategory: vi.fn(),
    recordExpense: vi.fn(),
    updateExpense: vi.fn(),
    deleteExpense: vi.fn(),
    listLoginStaff: vi.fn(),
    exportCsv: vi.fn(),
  },
}));

const CATEGORIES: ExpenseCategory[] = [
  { id: "rent", name: "Rent", is_active: true, used: 1 },
  { id: "tea", name: "Tea & sundries", is_active: true, used: 2 },
  { id: "old", name: "Old", is_active: false, used: 0 },
];

const TEA: ExpenseRow = {
  id: "e1",
  category_id: "tea",
  category_name: "Tea & sundries",
  amount: 75_000,
  business_date: "2026-11-08",
  payment_method: "cash",
  paid_from_drawer: true,
  cash_session_id: "s1",
  payee: "CEB",
  note: null,
  recorded_by_name: "Owner",
  created_at: "2026-11-08T09:00:00.000Z",
};

const RENT: ExpenseRow = {
  id: "e2",
  category_id: "rent",
  category_name: "Rent",
  amount: 4_500_000,
  business_date: "2026-11-01",
  payment_method: "bank_transfer",
  paid_from_drawer: false,
  cash_session_id: null,
  payee: "Landlord",
  note: "November",
  recorded_by_name: "Owner",
  created_at: "2026-11-01T09:00:00.000Z",
};

const LIST: ExpenseList = {
  range: { from: "2026-11-01", to: "2026-11-30" },
  rows: [TEA, RENT],
  by_category: [
    { category_id: "tea", name: "Tea & sundries", amount: 75_000, count: 1 },
    { category_id: "rent", name: "Rent", amount: 4_500_000, count: 1 },
  ],
  total: 4_575_000,
  from_drawer: 75_000,
};

const SESSION = { id: "s1", status: "open" } as unknown as CashSession;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 480 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 900 });
});

beforeEach(() => {
  vi.mocked(commands.businessToday).mockImplementation(() => ok("2026-11-08"));
  vi.mocked(commands.currentCashSession).mockImplementation(() => ok(SESSION));
  vi.mocked(commands.expenseCategories).mockImplementation(() => ok(CATEGORIES));
  vi.mocked(commands.expenseList).mockImplementation(() => ok(LIST));
  vi.mocked(commands.recordExpense).mockImplementation(() => ok(TEA));
  vi.mocked(commands.updateExpense).mockImplementation(() => ok(TEA));
  vi.mocked(commands.deleteExpense).mockImplementation(() => ok(null));
  vi.mocked(commands.saveExpenseCategory).mockImplementation(() => ok("new"));
  vi.mocked(commands.listLoginStaff).mockImplementation(() => ok([]));
});

/** The screen as `role` would see it (the Owner by default: only the Owner may use the drawer). */
function renderAs(role = "Owner", permissions: string[] = ["EXPENSE_MANAGE", "DATA_EXPORT"]) {
  function AsRole({ children }: { children: ReactNode }) {
    const { setSession } = useSession();
    useEffect(
      () => setSession(session({ role_name: role, permissions: permissions as never })),
      [setSession],
    );
    return <>{children}</>;
  }
  return renderWithProviders(
    <AsRole>
      <ExpensesScreen />
    </AsRole>,
  );
}

async function table() {
  return screen.findByRole("table", { name: "Expenses" });
}

/** The order of the rows' categories, top to bottom. */
function categoryOrder(grid: HTMLElement): string[] {
  return within(grid)
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getAllByRole("cell")[1]?.textContent ?? "");
}

function openMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0 });
}

async function openAdd() {
  const add = await screen.findByRole("button", { name: "Add expense" });
  await waitFor(() => expect(add).toBeEnabled());
  fireEvent.click(add);
}

describe("ExpensesScreen", () => {
  it("lists this month's expenses with a summary strip, and filters by category", async () => {
    renderAs();
    const grid = await table();
    expect(await within(grid).findByText("Cash from the drawer")).toBeInTheDocument();
    expect(within(grid).getByText("Landlord · November")).toBeInTheDocument();
    const strip = within(screen.getByLabelText("Summary"));
    expect(strip.getByText("Rs 45,750.00")).toBeInTheDocument();
    expect(strip.getByText("Subtracted in Profit & Loss")).toBeInTheDocument();
    expect(strip.getByText("2")).toBeInTheDocument();
    expect(strip.getByText("Rent")).toBeInTheDocument();
    expect(strip.getByText("Rs 45,000.00")).toBeInTheDocument();
    expect(commands.expenseList).toHaveBeenCalledWith({ kind: "month", year: 2026, month: 11 }, null);
    chooseOption(screen.getByLabelText("Category"), "Rent");
    await waitFor(() =>
      expect(commands.expenseList).toHaveBeenLastCalledWith({ kind: "month", year: 2026, month: 11 }, "rent"),
    );
  });

  it("sorts every column from its header, amounts as numbers", async () => {
    renderAs();
    const grid = await table();
    await within(grid).findByText("Landlord · November");
    expect(categoryOrder(grid)).toEqual(["Tea & sundries", "Rent"]);
    for (const name of ["Date", "Category", "Description", "Paid by", "Amount"])
      expect(within(grid).getByRole("button", { name })).toBeInTheDocument();
    openMenu(within(grid).getByRole("button", { name: "Amount" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Desc" }));
    await waitFor(() => expect(categoryOrder(grid)).toEqual(["Rent", "Tea & sundries"]));
    openMenu(within(grid).getByRole("button", { name: "Category" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Desc" }));
    await waitFor(() => expect(categoryOrder(grid)).toEqual(["Tea & sundries", "Rent"]));
  });

  it("searches category, payee and note, and says when nothing matches", async () => {
    renderAs();
    const grid = await table();
    await within(grid).findByText("Landlord · November");
    fireEvent.change(screen.getByLabelText("Search category, payee or note"), { target: { value: "ceb" } });
    await waitFor(() => expect(categoryOrder(grid)).toEqual(["Tea & sundries"]));
    fireEvent.change(screen.getByLabelText("Search category, payee or note"), {
      target: { value: "nothing like it" },
    });
    expect(await within(grid).findByText("No expenses match your search.")).toBeInTheDocument();
  });

  it("records a drawer-paid expense as cash, today (the Owner)", async () => {
    renderAs();
    await openAdd();
    const form = await screen.findByRole("form", { name: "Add expense" });
    expect(optionNames(within(form).getByLabelText("Category"))).toEqual(["Rent", "Tea & sundries"]);
    chooseOption(within(form).getByLabelText("Category"), "Tea & sundries");
    fireEvent.change(within(form).getByLabelText("Amount (Rs)"), { target: { value: "750" } });
    chooseOption(within(form).getByLabelText("Paid by"), "Card");
    fireEvent.click(await within(form).findByLabelText(/cash from this counter's drawer/));
    expect(within(form).getByLabelText("Paid by")).toBeDisabled();
    fireEvent.change(within(form).getByLabelText("Paid to (optional)"), { target: { value: "CEB" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(commands.recordExpense).toHaveBeenCalledWith(
        {
          category_id: "tea",
          amount: 75_000,
          business_date: "2026-11-08",
          payment_method: "cash",
          paid_from_drawer: true,
          payee: "CEB",
          note: "",
        },
        null,
      ),
    );
    expect(await screen.findByText("Expense recorded.")).toBeInTheDocument();
  });

  it("never offers the drawer to anyone but the Owner", async () => {
    renderAs("Manager");
    await openAdd();
    const form = await screen.findByRole("form", { name: "Add expense" });
    expect(within(form).queryByLabelText(/drawer/)).not.toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText("Amount (Rs)"), { target: { value: "100" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(commands.recordExpense).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 10_000, paid_from_drawer: false }),
        null,
      ),
    );
  });

  it("shows why Rust refused, in the dialog", async () => {
    vi.mocked(commands.recordExpense).mockImplementationOnce(() =>
      err({ kind: "FORBIDDEN", perm: "CASH_PAY_IN_OUT" }),
    );
    renderAs();
    await openAdd();
    const form = await screen.findByRole("form", { name: "Add expense" });
    fireEvent.change(within(form).getByLabelText("Amount (Rs)"), { target: { value: "100" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("You don't have permission to do this.");
  });

  it("can't pay from the drawer without an open shift", async () => {
    vi.mocked(commands.currentCashSession).mockImplementation(() => ok(null));
    renderAs();
    await openAdd();
    const form = await screen.findByRole("form", { name: "Add expense" });
    expect(await within(form).findByLabelText(/needs an open shift/)).toBeDisabled();
  });

  it("opens a drawer expense for editing with its cash facts locked", async () => {
    renderAs();
    const grid = await table();
    fireEvent.click(await within(grid).findByText("CEB"));
    const form = await screen.findByRole("form", { name: "Edit expense" });
    expect(within(form).getByLabelText("Amount (Rs)")).toBeDisabled();
    expect(within(form).getByText(/amount, date and method are fixed/)).toBeInTheDocument();
    chooseOption(within(form).getByLabelText("Category"), "Rent");
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(commands.updateExpense).toHaveBeenCalledWith(
        "e1",
        expect.objectContaining({ category_id: "rent", amount: 75_000, paid_from_drawer: true }),
      ),
    );
    expect(await screen.findByText("Expense saved.")).toBeInTheDocument();
  });

  it("deletes after explaining the cash goes back (the Owner)", async () => {
    renderAs();
    const grid = await table();
    await within(grid).findByText("CEB");
    fireEvent.click(within(grid).getAllByRole("button", { name: "Delete expense" })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/cash goes back into the drawer/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(commands.deleteExpense).toHaveBeenCalledWith("e1", null));
    expect(await screen.findByText("Expense deleted.")).toBeInTheDocument();
  });

  it("lets a Manager delete an ordinary expense, but not one paid from the drawer", async () => {
    renderAs("Manager");
    const grid = await table();
    await within(grid).findByText("CEB");
    const [tea, rent] = within(grid).getAllByRole("button", { name: "Delete expense" });
    fireEvent.click(tea as HTMLElement);
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Only the Owner can do that/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(rent as HTMLElement);
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(commands.deleteExpense).toHaveBeenCalledWith("e2", null));
  });

  it("keeps Categories and Export in the ⋮ menu, and the categories in a dialog", async () => {
    renderAs();
    await table();
    openMenu(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: /Export/ })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Expense Categories" }));
    const dialog = await screen.findByRole("dialog", { name: "Expense Categories" });
    fireEvent.change(within(dialog).getByLabelText("New category"), { target: { value: "Security" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(commands.saveExpenseCategory).toHaveBeenCalledWith(null, { name: "Security", is_active: true }),
    );
    expect(await screen.findByText("Category added.")).toBeInTheDocument();
    const rent = within(dialog).getByDisplayValue("Rent").closest("li");
    expect(rent).not.toBeNull();
    if (rent) fireEvent.click(within(rent).getByRole("button", { name: "Retire" }));
    await waitFor(() =>
      expect(commands.saveExpenseCategory).toHaveBeenLastCalledWith("rent", {
        name: "Rent",
        is_active: false,
      }),
    );
    expect(await screen.findByText("Category retired.")).toBeInTheDocument();
  });

  it("hides Export from someone without DATA_EXPORT", async () => {
    renderAs("Manager", ["EXPENSE_MANAGE"]);
    await table();
    openMenu(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Expense Categories" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Export/ })).not.toBeInTheDocument();
  });
});
