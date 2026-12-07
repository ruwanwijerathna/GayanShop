import type { Perm, SessionInfo } from "@/db/bindings";

/** UI-side check for HIDING controls only — Rust enforces every permission (AGENT.md §2). */
export function hasPerm(session: SessionInfo | null, perm: Perm): boolean {
  return session?.permissions.includes(perm) ?? false;
}

/** Mirrors `OWNER_ROLE` / `SUPPORT_ROLE` in `domain::permissions`. */
export const OWNER_ROLE = "Owner";
export const SUPPORT_ROLE = "Support";

/** THE Owner. Used only for owner-invariant hints (e.g. "the last Owner"), never for page access. */
export function isOwner(session: SessionInfo | null): boolean {
  return session?.role_name === OWNER_ROLE;
}

/** Owner-tier (the Owner and the owner-created Support role): reaches the Owner-only pages — the counter
 * dashboard, Cash and the Logs. Hiding only; Rust's `require_owner` enforces. Mirrors `is_owner_tier`. */
export function isOwnerTier(session: SessionInfo | null): boolean {
  return session?.role_name === OWNER_ROLE || session?.role_name === SUPPORT_ROLE;
}

/** Where a signed-in staff member starts: owner-tier on the counter dashboard, anyone else at the till if
 * they may sell, otherwise on Products & Stock. */
export function landingPath(session: SessionInfo | null): "/" | "/pos" | "/products" {
  if (isOwnerTier(session)) return "/";
  return hasPerm(session, "SALE_CREATE") ? "/pos" : "/products";
}
