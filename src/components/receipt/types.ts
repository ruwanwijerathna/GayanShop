import type {
  CashVarianceReport,
  FinancialSummary_Serialize as FinancialSummary,
  HourlySalesRow,
  Logo,
  ReceiptData_Serialize as ReceiptData,
  ReturnsReport_Serialize as ReturnsReport,
  StaffPerformanceRow_Serialize as StaffPerformanceRow,
  StockHealthReport_Serialize as StockHealthReport,
  ZReport_Serialize as ZReportData,
} from "@/db/bindings";

export type { ReceiptData, ZReportData };

export interface CashMovementPrintData {
  kind: "pay_in" | "pay_out" | "no_sale" | string;
  amount: number;
  reason: string;
  staff: string;
  approved_by?: string | null;
  created_at: string;
  business_date?: string;
  store_name?: string;
}

export interface EstimateLine {
  name: string;
  name_si?: string | null;
  qty: number;
  unit_price: number;
  total: number;
}

export interface EstimatePrintData {
  estimate_no: string;
  created_at: string;
  prepared_by: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  lines: EstimateLine[];
  item_count: number;
  total: number;
  valid_days?: number;
  note?: string;
  store_name?: string;
}

export type ReportPrintPayload =
  | {
      section: "pnl";
      periodLabel: string;
      scopeLabel: string;
      current: FinancialSummary;
    }
  | {
      section: "staff";
      periodLabel: string;
      scopeLabel: string;
      rows: StaffPerformanceRow[];
    }
  | {
      section: "returns";
      periodLabel: string;
      scopeLabel: string;
      report: ReturnsReport;
    }
  | {
      section: "hourly";
      periodLabel: string;
      scopeLabel: string;
      rows: HourlySalesRow[];
    }
  | {
      section: "stock";
      periodLabel: string;
      scopeLabel: string;
      report: StockHealthReport;
    }
  | {
      section: "cash_variance";
      periodLabel: string;
      scopeLabel: string;
      report: CashVarianceReport;
    };

export type PrintableItem =
  | {
      type: "sale";
      data: ReceiptData;
      logo?: Logo | null;
      logoDataUrl?: string | null;
      storeName?: string;
      qr?: boolean;
    }
  | {
      type: "return_exchange";
      data: ReceiptData;
      logo?: Logo | null;
      logoDataUrl?: string | null;
      storeName?: string;
      qr?: boolean;
    }
  | {
      type: "z_report";
      data: ZReportData;
      logo?: Logo | null;
      logoDataUrl?: string | null;
      storeName?: string;
    }
  | {
      type: "cash_movement";
      data: CashMovementPrintData;
      logo?: Logo | null;
      logoDataUrl?: string | null;
      storeName?: string;
    }
  | {
      type: "estimate";
      data: EstimatePrintData;
      logo?: Logo | null;
      logoDataUrl?: string | null;
      storeName?: string;
    }
  | {
      type: "report_summary";
      data: ReportPrintPayload;
      logo?: Logo | null;
      logoDataUrl?: string | null;
      storeName?: string;
    };
