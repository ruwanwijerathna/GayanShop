import { OWNER_ROLE, SUPPORT_ROLE } from "@/lib/permissions";

const OWNER_ROLE_UPPER = OWNER_ROLE.toUpperCase();
const SUPPORT_ROLE_UPPER = SUPPORT_ROLE.toUpperCase();

/**
 * Scales a numeric value by a display factor percentage (0–100) for non-owner-tier roles.
 * Returns the original value unchanged when the role is Owner or Support.
 */
export function applyDisplayFactor(
  value: number,
  displayFactorPct: number,
  role: string | null | undefined,
): number {
  if (!Number.isFinite(value)) return value;

  const normalizedRole = role?.trim().toUpperCase();
  if (normalizedRole === OWNER_ROLE_UPPER || normalizedRole === SUPPORT_ROLE_UPPER) {
    return value;
  }

  const pct = Number.isFinite(displayFactorPct) ? Math.min(100, Math.max(0, displayFactorPct)) : 100;

  if (pct === 100) return value;
  if (pct === 0) return 0;

  return (value * pct) / 100;
}

/**
 * Integer variant of `applyDisplayFactor` for money cents and discrete counts so
 * `formatMoney` always receives a safe integer.
 */
export function scaleDisplayInt(
  value: number,
  displayFactorPct: number,
  role: string | null | undefined,
): number {
  const scaled = applyDisplayFactor(value, displayFactorPct, role);
  return Number.isFinite(scaled) ? Math.round(scaled) : scaled;
}
