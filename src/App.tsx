import { RouterProvider } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExplicitLockContext } from "@/app/lock-context";
import { createAppRouter } from "@/app/router";
import { useSession } from "@/app/session";
import { useApplyTheme } from "@/components/common/ThemeToggle";
import { CommandError } from "@/db/client";
import { useAppStatus, useDevicePrefs } from "@/db/hooks";
import { cartStore } from "@/features/pos/store/cart.store";
import { FirstRunWizard } from "@/features/auth/FirstRunWizard";
import { BootstrapResume } from "@/features/auth/JoinStore";
import { RestoreRecovery } from "@/features/backup/RestoreRecovery";
import { LoginScreen } from "@/features/auth/LoginScreen";
import { isUiLanguage, translateError } from "@/i18n";

/** Routes the app: first-run wizard (or joining a store and pulling its history) → login (PIN) → logged-in
 * shell. Rust is the source of truth. */
function App() {
  const { t, i18n } = useTranslation();
  const status = useAppStatus();
  const prefs = useDevicePrefs();
  const { session: mirror, setSession } = useSession();
  const qc = useQueryClient();

  const rustSession = status.data?.session ?? null;
  const sessionKey = rustSession?.staff_id ?? null;

  // A fresh router for each signed-in session: the next user never inherits the previous user's route or any
  // open dialog, because the whole route tree is rebuilt. Keyed on who is signed in.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- sessionKey is a deliberate reset key, not a value the factory reads
  const router = useMemo(() => createAppRouter(), [sessionKey]);

  // A session that ends without an explicit lock/logout was ended by Rust's idle auto-lock (doc §3.5).
  // Derived while rendering (React "adjust state when a value changes" pattern), not in an effect.
  const [prevKey, setPrevKey] = useState<string | null>(sessionKey);
  const [explicitLock, setExplicitLock] = useState(false);
  const [wasLocked, setWasLocked] = useState(false);
  if (sessionKey !== prevKey) {
    setPrevKey(sessionKey);
    setWasLocked(prevKey !== null && sessionKey === null && !explicitLock);
    setExplicitLock(false);
  }
  const markExplicitLock = useCallback(() => setExplicitLock(true), []);

  // Keep the read-only session mirror (used by <Can>) in step with Rust.
  useEffect(() => setSession(rustSession), [rustSession, setSession]);

  // Security — the session/state leak fix. When a session ends (explicit logout, idle auto-lock, or a user
  // switch, which always passes through signed-out), drop the previous user's cached query data and transient
  // UI state, and clear the route, so the next user who signs in can never see or act on any of it. The
  // logged-in shell is unmounted while signed out, so no feature query has an observer to refill the cache.
  const cleanedKey = useRef(sessionKey);
  useEffect(() => {
    if (cleanedKey.current === sessionKey) return;
    const wasSignedIn = cleanedKey.current !== null;
    cleanedKey.current = sessionKey;
    // Fire on any change away from a signed-in user — logout/lock (→ signed-out) and a direct user switch
    // (A → B) alike — so nothing of the previous user survives into the next session.
    if (wasSignedIn) {
      cartStore.getState().clear();
      qc.clear();
      window.location.hash = "";
    }
  }, [sessionKey, qc]);

  // Apply the saved language only when the staff member (or their saved language) changes. Re-applying on
  // every effect run would undo a live EN ↔ සිං switch, because the session copy stays stale until re-login.
  const language = rustSession?.ui_language ?? prefs.data?.default_language;
  const languageKey = `${sessionKey ?? ""}:${language ?? ""}`;
  const appliedLanguageKey = useRef<string | null>(null);
  useEffect(() => {
    if (!language || !isUiLanguage(language) || appliedLanguageKey.current === languageKey) return;
    appliedLanguageKey.current = languageKey;
    if (i18n.resolvedLanguage !== language) void i18n.changeLanguage(language);
  }, [language, languageKey, i18n]);

  useApplyTheme(prefs.data?.theme ?? "light");

  if (status.error) {
    const message =
      status.error instanceof CommandError
        ? translateError(i18n.t, status.error.error)
        : t("errors:INTERNAL");
    return (
      <main role="alert" className="flex min-h-screen items-center justify-center bg-background p-6 text-lg">
        {message}
      </main>
    );
  }
  if (!status.data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        {t("table.loading")}
      </main>
    );
  }
  if (!status.data.initialized) return <FirstRunWizard />;
  if (status.data.bootstrap_pending) return <BootstrapResume />;
  if (status.data.restore_pending) return <RestoreRecovery />;
  if (!rustSession) return <LoginScreen storeName={status.data.store_name ?? null} wasLocked={wasLocked} />;
  // Wait for the session mirror to catch up with Rust before mounting the shell, so the route guards
  // (which read the mirror) never route the new user with the previous user's session.
  if (mirror?.staff_id !== rustSession.staff_id) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        {t("table.loading")}
      </main>
    );
  }
  return (
    <ExplicitLockContext.Provider value={markExplicitLock}>
      <RouterProvider router={router} />
    </ExplicitLockContext.Provider>
  );
}

export default App;
