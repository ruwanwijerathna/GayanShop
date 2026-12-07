import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  commands,
  type AuditLogRow_Serialize as Row,
  type ChainReport_Serialize as ChainReport,
} from "@/db/bindings";
import { chooseOption, ok, renderWithProviders } from "@/test/render";
import { AuditLogScreen } from "./AuditLogScreen";

vi.mock("@/db/bindings", () => ({
  commands: {
    businessToday: vi.fn(),
    auditPage: vi.fn(),
    auditVerify: vi.fn(),
  },
}));

const row = (over: Partial<Row>): Row => ({
  id: "a1",
  device_id: "device-0000-aaaa",
  device_seq: 1,
  staff_id: "owner",
  staff_name: "Gayan",
  staff_role: "Owner",
  approved_by: null,
  approver_name: null,
  action: "AUTH_LOGIN",
  entity_type: null,
  entity_id: null,
  metadata: "{}",
  business_date: "2026-12-07",
  created_at: "2026-12-07T04:30:00.000Z",
  ...over,
});

const LOGIN = row({ id: "a1", action: "AUTH_LOGIN", staff_name: "Gayan", staff_role: "Owner" });
const VOID = row({
  id: "a2",
  action: "VOID_ORDER",
  staff_name: "Nimal",
  staff_role: "Cashier",
  entity_type: "orders",
  entity_id: "order-123",
  metadata: '{"reason":"MISTAKE"}',
  created_at: "2026-12-07T05:00:00.000Z",
});

beforeEach(() => {
  vi.mocked(commands.businessToday).mockReturnValue(ok("2026-12-07"));
  vi.mocked(commands.auditPage).mockReturnValue(ok({ rows: [VOID, LOGIN], next_cursor: null }));
  vi.mocked(commands.auditVerify).mockReturnValue(
    ok([{ device_id: "device-0000-aaaa", ok: true, rows_checked: 2, first_break: null }] as ChainReport[]),
  );
});

describe("AuditLogScreen", () => {
  it("shows each entry with its actor, role and a human action label", async () => {
    renderWithProviders(<AuditLogScreen />);
    expect(await screen.findByText("Gayan")).toBeInTheDocument();
    expect(screen.getByText("Nimal")).toBeInTheDocument();
    expect(screen.getByText("Logged in")).toBeInTheDocument();
    expect(screen.getByText("Bill voided")).toBeInTheDocument();
    // The actor's role rides alongside their name.
    expect(screen.getByText("Cashier")).toBeInTheDocument();
  });

  it("filters by free text", async () => {
    renderWithProviders(<AuditLogScreen />);
    await screen.findByText("Gayan");
    fireEvent.change(screen.getByLabelText("Search actor, action, record or details"), {
      target: { value: "Nimal" },
    });
    expect(screen.queryByText("Gayan")).not.toBeInTheDocument();
    expect(screen.getByText("Nimal")).toBeInTheDocument();
  });

  it("filters by action", async () => {
    renderWithProviders(<AuditLogScreen />);
    await screen.findByText("Gayan");
    chooseOption(screen.getByLabelText("Action"), "Logged in");
    // Only the login entry survives: its actor stays, the void's actor is gone.
    await waitFor(() => expect(screen.queryByText("Nimal")).not.toBeInTheDocument());
    expect(screen.getByText("Gayan")).toBeInTheDocument();
  });

  it("reveals the full payload when a row is expanded", async () => {
    renderWithProviders(<AuditLogScreen />);
    await screen.findByText("Bill voided");
    fireEvent.click(screen.getByText("Bill voided"));
    const payload = await screen.findByText(/"reason": "MISTAKE"/);
    expect(payload).toBeInTheDocument();
    expect(screen.getByText("orders · order-123")).toBeInTheDocument();
  });

  it("verifies the hash chain on demand", async () => {
    renderWithProviders(<AuditLogScreen />);
    await screen.findByText("Gayan");
    fireEvent.click(screen.getByRole("button", { name: "Verify chain" }));
    const status = await screen.findByText(/intact/);
    expect(status).toHaveTextContent(/2 entries/);
    expect(commands.auditVerify).toHaveBeenCalled();
  });
});
