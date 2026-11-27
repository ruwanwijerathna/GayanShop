// A typed discount: always a percentage of `base` (e.g. "5", "5%", "2.5", "2.5%"). Percentages round
// DOWN to the cent, so "5" never lands one cent above the 5% cashier limit (doc §3.7).
import { type Money } from "@/lib/money";

export function parseDiscount(input: string, base: Money): Money | null {
  const s = input.trim();
  if (s === "") return 0;
  const pct = /^(\d{1,3})(?:\.(\d{1,2}))?\s*%?$/.exec(s);
  if (!pct) return null;
  const hundredths =
    Number.parseInt(pct[1] ?? "0", 10) * 100 + Number.parseInt((pct[2] ?? "").padEnd(2, "0") || "0", 10);
  if (hundredths > 10_000) return null;
  return Math.floor((base * hundredths) / 10_000);
}

/** Converts an existing discount amount back to a percentage string for editing (e.g. "5" or "2.5"). */
export function formatDiscountPercent(discount: Money, base: Money): string {
  if (discount <= 0 || base <= 0) return "";
  const hundredths = Math.round((discount * 10_000) / base);
  const whole = Math.floor(hundredths / 100);
  const frac = hundredths % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}
