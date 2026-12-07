import type { ReactNode } from "react";
import type { Perm } from "@/db/bindings";
import {
  Navigate,
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
  useSearch,
} from "@tanstack/react-router";
import { AuditLogScreen } from "@/features/audit/AuditLogScreen";
import { CashScreen } from "@/features/cash/CashScreen";
import { HomePage } from "./HomePage";
import { PosScreen } from "@/features/pos/PosScreen";
import { QuickSalesScreen } from "@/features/quick-sales/QuickSalesScreen";
import { CustomersScreen } from "@/features/customers/CustomersScreen";
import { ExpensesScreen } from "@/features/expenses/ExpensesScreen";
import { OrdersScreen } from "@/features/orders/OrdersScreen";
import { ReportsScreen } from "@/features/reports/ReportsScreen";
import { StaffScreen } from "@/features/staff/StaffScreen";
import { AppShell } from "./AppShell";
import { ProductsStockPage } from "./ProductsStockPage";
import { SettingsPage } from "./SettingsPage";
import { useSession } from "./session";
import { hasPerm, isOwnerTier, landingPath } from "@/lib/permissions";

// Hash history: the app is served from Tauri's asset protocol, so routes must not depend on a server.
const rootRoute = createRootRoute({ component: AppShell });

/** The Owner's own pages: anyone else is sent to where they start (the till, or Products & Stock). Rust refuses
 * the pages' commands to anyone else as well. */
function OwnerOnly({ children }: { children: ReactNode }) {
  const { session } = useSession();
  if (!isOwnerTier(session)) return <Navigate to={landingPath(session)} replace />;
  return children;
}

/** A page for holders of `perm` (Rust refuses its commands to anyone else); others go to where they start. */
function RequirePerm({ perm, children }: { perm: Perm; children: ReactNode }) {
  const { session } = useSession();
  if (!hasPerm(session, perm)) return <Navigate to={landingPath(session)} replace />;
  return children;
}

export const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: () => (
    <OwnerOnly>
      <HomePage />
    </OwnerOnly>
  ),
});
export const auditRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/audit",
  component: () => (
    <OwnerOnly>
      <AuditLogScreen />
    </OwnerOnly>
  ),
});

export const productsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products",
  component: ProductsStockPage,
});

export const batchesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/batches",
  // Batches feature is retired in favor of direct product stock & cost; redirect to Products.
  beforeLoad: () => {
    throw redirect({ to: "/products" });
  },
});

export const cashRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cash",
  component: () => (
    <OwnerOnly>
      <CashScreen />
    </OwnerOnly>
  ),
});

export const posRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/pos",
  component: PosScreen,
});

export const inventoryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/inventory",
  // Stock now lives on Products & Stock; old links and bookmarks land there.
  beforeLoad: () => {
    throw redirect({ to: "/products" });
  },
});

export const quickSalesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/quick-sales",
  component: QuickSalesScreen,
});

export const customersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/customers",
  component: CustomersScreen,
});

export const expensesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/expenses",
  component: () => (
    <RequirePerm perm="EXPENSE_MANAGE">
      <ExpensesScreen />
    </RequirePerm>
  ),
});

export const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports",
  component: ReportsScreen,
});

export interface OrdersSearch {
  /** A bill number scanned elsewhere in the app: Bills finds it and opens it. */
  receipt?: string;
  /** When it was scanned, so scanning the same bill twice opens it twice. */
  at?: number;
}

function OrdersPage() {
  const { receipt, at } = useSearch({ strict: false }) as OrdersSearch;
  return <OrdersScreen scanned={receipt ? { receipt, at: at ?? 0 } : null} />;
}

export const ordersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/orders",
  validateSearch: (s: Record<string, unknown>): OrdersSearch => ({
    receipt: typeof s.receipt === "string" && s.receipt !== "" ? s.receipt : undefined,
    at: typeof s.at === "number" ? s.at : undefined,
  }),
  component: OrdersPage,
});

export const staffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/staff",
  component: StaffScreen,
});

export const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

export const routeTree = rootRoute.addChildren([
  homeRoute,
  posRoute,
  cashRoute,
  productsRoute,
  batchesRoute,
  auditRoute,
  inventoryRoute,
  quickSalesRoute,
  customersRoute,
  expensesRoute,
  reportsRoute,
  ordersRoute,
  staffRoute,
  settingsRoute,
]);

export function createAppRouter() {
  return createRouter({ routeTree, history: createHashHistory() });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
