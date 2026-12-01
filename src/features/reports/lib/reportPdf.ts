import { jsPDF } from "jspdf";
import type {
  CashVarianceReport,
  FinancialSummary_Serialize as FinancialSummary,
  HourlySalesRow,
  ReturnsReport_Serialize as ReturnsReport,
  StaffPerformanceRow_Serialize as StaffPerformanceRow,
  StockHealthReport_Serialize as StockHealthReport,
} from "@/db/bindings";
import { formatMoney } from "@/lib/money";

export interface FullReportPdfInput {
  storeName: string;
  periodLabel: string;
  scopeLabel: string;
  summary: FinancialSummary | null;
  staff: StaffPerformanceRow[];
  returnsReport: ReturnsReport | null;
  hourly: HourlySalesRow[];
  stockHealth: StockHealthReport | null;
  cashVariance: CashVarianceReport | null;
}

function fmtHour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00 ${suffix}`;
}

/** Generate an A4 (`210 x 297 mm`) PDF containing all active store reports. */
export function buildFullReportPdf(input: FullReportPdfInput): Uint8Array {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageH = 297;
  const margin = 14;
  const rightX = 210 - margin;
  let y = 16;

  const ensureSpace = (needed = 12) => {
    if (y + needed > pageH - 14) {
      doc.addPage();
      y = 16;
    }
  };

  const sectionHeader = (title: string) => {
    ensureSpace(16);
    y += 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(title, margin, y);
    y += 2;
    doc.setDrawColor(200, 200, 200);
    doc.line(margin, y, rightX, y);
    y += 5;
  };

  const kvRow = (label: string, value: string, bold = false) => {
    ensureSpace(7);
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    doc.text(label, margin, y);
    doc.text(value, rightX, y, { align: "right" });
    y += 5.5;
  };

  const tableRow = (cols: { text: string; x: number; align?: "left" | "right" }[], bold = false) => {
    ensureSpace(7);
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(9);
    doc.setTextColor(bold ? 15 : 51, bold ? 23 : 65, bold ? 42 : 85);
    for (const c of cols) {
      doc.text(c.text, c.x, y, c.align ? { align: c.align } : undefined);
    }
    y += 5.2;
  };

  // Title banner
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(`${input.storeName} — Business Reports`, margin, y);
  y += 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Period: ${input.periodLabel}   |   Scope: ${input.scopeLabel}`, margin, y);
  y += 6;

  // 1. Profit & Loss
  if (input.summary) {
    const s = input.summary;
    sectionHeader("1. Profit & Loss Summary");
    kvRow("Sales count", String(s.sales_count));
    kvRow("Gross sales", formatMoney(s.gross_sales));
    kvRow("Discounts", formatMoney(s.discounts));
    kvRow("Net sales (Revenue)", formatMoney(s.net_sales), true);
    kvRow("Average sale", formatMoney(s.avg_basket));
    if (s.cogs !== null) kvRow("Cost of goods sold", formatMoney(s.cogs));
    if (s.gross_profit !== null) kvRow("Gross profit", formatMoney(s.gross_profit), true);
    if (s.net_profit !== null) kvRow("Net profit", formatMoney(s.net_profit), true);
    kvRow("Voids", `${s.void_count} (${formatMoney(s.void_value)})`);
  }

  // 2. Staff Performance
  sectionHeader("2. Staff / Salesperson Performance");
  if (input.staff.length === 0) {
    kvRow("No staff sales in this period.", "");
  } else {
    tableRow(
      [
        { text: "Staff", x: margin },
        { text: "Bills", x: 98, align: "right" },
        { text: "Items", x: 118, align: "right" },
        { text: "Discounts", x: 148, align: "right" },
        { text: "Net Sales", x: 180, align: "right" },
        { text: "Voids", x: rightX, align: "right" },
      ],
      true,
    );
    for (const r of input.staff) {
      tableRow([
        { text: r.staff_name.slice(0, 32), x: margin },
        { text: String(r.sales_count), x: 98, align: "right" },
        { text: String(r.items_sold), x: 118, align: "right" },
        { text: formatMoney(r.discounts), x: 148, align: "right" },
        { text: formatMoney(r.net_sales), x: 180, align: "right" },
        { text: String(r.void_count), x: rightX, align: "right" },
      ]);
    }
  }

  // 3. Returns & Exchanges
  if (input.returnsReport) {
    const rr = input.returnsReport;
    sectionHeader("3. Returns & Exchanges");
    kvRow("Exchange bills", String(rr.exchange_count));
    kvRow("Returned units", String(rr.returned_items));
    kvRow("Total exchange credit", formatMoney(rr.exchange_credit), true);
    kvRow("Late exchanges (>7 days)", String(rr.late_exchanges));
    for (const p of rr.top_products.slice(0, 15)) {
      kvRow(`  ${p.product_name} (x${p.qty})`, formatMoney(p.credit));
    }
  }

  // 4. Peak Hours / Hourly Sales
  sectionHeader("4. Peak Hours / Hourly Sales");
  if (input.hourly.length === 0) {
    kvRow("No sales in this period.", "");
  } else {
    tableRow(
      [
        { text: "Hour", x: margin },
        { text: "Sales count", x: 120, align: "right" },
        { text: "Net sales", x: rightX, align: "right" },
      ],
      true,
    );
    for (const h of input.hourly) {
      tableRow([
        { text: fmtHour(h.hour), x: margin },
        { text: String(h.sales_count), x: 120, align: "right" },
        { text: formatMoney(h.net_sales), x: rightX, align: "right" },
      ]);
    }
  }

  // 5. Stock Health & Dead Stock
  if (input.stockHealth) {
    const sh = input.stockHealth;
    sectionHeader("5. Stock Health & Slow-Moving (30d+ Dead Stock)");
    kvRow("Out of stock items", String(sh.out_of_stock_count), true);
    kvRow("Low stock items (1-5 units)", String(sh.low_stock_count));
    kvRow("Dead stock items (no sale in 30d)", String(sh.dead_stock_count));
    if (sh.dead_stock_value !== null) {
      kvRow("Dead stock value at cost", formatMoney(sh.dead_stock_value), true);
    }
    if (sh.low_stock.length > 0) {
      y += 2;
      tableRow(
        [
          { text: "Low / Out of Stock (Top 20)", x: margin },
          { text: "On Hand", x: 150, align: "right" },
          { text: "Last Sold", x: rightX, align: "right" },
        ],
        true,
      );
      for (const r of sh.low_stock.slice(0, 20)) {
        tableRow([
          { text: r.name.slice(0, 46), x: margin },
          { text: String(r.on_hand), x: 150, align: "right" },
          { text: r.last_sold_date ?? "Never", x: rightX, align: "right" },
        ]);
      }
    }
    if (sh.dead_stock.length > 0) {
      y += 2;
      tableRow(
        [
          { text: "Dead Stock (Top 20)", x: margin },
          { text: "On Hand", x: 130, align: "right" },
          { text: "Value", x: 164, align: "right" },
          { text: "Last Sold", x: rightX, align: "right" },
        ],
        true,
      );
      for (const r of sh.dead_stock.slice(0, 20)) {
        tableRow([
          { text: r.name.slice(0, 40), x: margin },
          { text: String(r.on_hand), x: 130, align: "right" },
          { text: r.stock_value !== null ? formatMoney(r.stock_value) : "—", x: 164, align: "right" },
          { text: r.last_sold_date ?? "Never", x: rightX, align: "right" },
        ]);
      }
    }
  }

  // 6. Cash Variance & Drawer Movements
  if (input.cashVariance) {
    const cv = input.cashVariance;
    sectionHeader("6. Cash Variance & Drawer Movements");
    kvRow("Closed shifts", String(cv.session_count));
    kvRow("Short / Over shifts", `${cv.short_count} / ${cv.over_count}`);
    kvRow("Net variance", formatMoney(cv.total_variance), true);
    kvRow("Total Pay-in / Pay-out", `${formatMoney(cv.total_pay_in)} / ${formatMoney(cv.total_pay_out)}`);
    kvRow("No-sale drawer opens", String(cv.no_sale_count));
    if (cv.sessions.length > 0) {
      y += 2;
      tableRow(
        [
          { text: "Date", x: margin },
          { text: "Counter", x: 52 },
          { text: "Opened by", x: 76 },
          { text: "Pay In", x: 132, align: "right" },
          { text: "Pay Out", x: 164, align: "right" },
          { text: "Variance", x: rightX, align: "right" },
        ],
        true,
      );
      for (const s of cv.sessions.slice(0, 25)) {
        tableRow([
          { text: s.business_date, x: margin },
          { text: s.device_code, x: 52 },
          { text: s.opened_by_name.slice(0, 18), x: 76 },
          { text: formatMoney(s.pay_in), x: 132, align: "right" },
          { text: formatMoney(s.pay_out), x: 164, align: "right" },
          { text: formatMoney(s.variance), x: rightX, align: "right" },
        ]);
      }
    }
  }

  return new Uint8Array(doc.output("arraybuffer"));
}
