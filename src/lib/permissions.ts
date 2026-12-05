import type { Perm, SessionInfo } from "@/db/bindings";

/** UI-side check for HIDING controls only — Rust enforces every permission (AGENT.md §2). */
export function hasPerm(session: SessionInfo | null, perm: Perm): boolean {
  return session?.permissions.includes(perm) ?? false;
}

/** Mirrors `OWNER_ROLE` in `domain::permissions`. */
export const OWNER_ROLE = "Owner";

/** The Owner's own pages (the counter dashboard and Cash): hiding only, Rust refuses everyone else. */
export function isOwner(session: SessionInfo | null): boolean {
  return session?.role_name === OWNER_ROLE;
}

/** Where a signed-in staff member starts: the Owner on the counter dashboard, anyone else at the till if
 * they may sell, otherwise on Products & Stock. */
export function landingPath(session: SessionInfo | null): "/" | "/pos" | "/products" {
  if (isOwner(session)) return "/";
  return hasPerm(session, "SALE_CREATE") ? "/pos" : "/products";
}
