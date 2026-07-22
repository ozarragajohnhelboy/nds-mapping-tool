import { useCallback, useEffect, useState } from "react";
import {
  AUTH_EXPIRED_EVENT,
  type AuthMode,
  bootstrapAuth,
  clearToken,
  fetchAuthMode,
  fetchAuthUser,
  getToken,
  loginWithAdPassword,
  loginWithPassword,
  refreshAuthToken,
  tokenNeedsRefresh,
} from "../auth";
import { InternalSignInScreen } from "./InternalSignInScreen";
import { SignInScreen } from "./SignInScreen";

type Phase = "checking" | "signed-in" | "signed-out";

/** Renew the token on activity, as bt-upload-app's useAuthRefresh does. */
const ACTIVITY_THROTTLE_MS = 45 * 1000;
const MIN_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const BACKGROUND_CHECK_MS = 3 * 60 * 1000;
const ACTIVITY_EVENTS = ["mousedown", "keydown", "click", "touchstart", "scroll"] as const;

/** Assume "outside" until told otherwise — that path never prompts. */
const UNKNOWN_MODE: AuthMode = { network: "external", ntlm: false, externalAccounts: true };

/**
 * Nothing renders until the auth-server has issued a JWT.
 *
 * Inside the NDS network: try silent NTLM first; on failure show the staff
 * (AD password) screen. Outside: show the external `app_users` screen only —
 * never the Windows box or the AD form.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<Phase>("checking");
  const [invalidCredentials, setInvalidCredentials] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<AuthMode>(UNKNOWN_MODE);

  const runBootstrap = useCallback(async () => {
    setPhase("checking");
    setError("");
    const attempt = await bootstrapAuth();
    setInvalidCredentials(attempt.invalidCredentials);
    setError(attempt.error ?? "");
    setPhase(attempt.user ? "signed-in" : "signed-out");
  }, []);

  // Boot: existing session token first (no prompt), then NTLM if we're inside.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (getToken() && (await fetchAuthUser())) {
        if (!cancelled) setPhase("signed-in");
        return;
      }
      const current = await fetchAuthMode();
      if (cancelled) return;
      setMode(current);
      if (current.ntlm) {
        await runBootstrap();
      } else {
        setPhase("signed-out");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [runBootstrap]);

  // A 401 mid-session (expired or revoked token) takes the screen back.
  useEffect(() => {
    const onExpired = () => {
      setInvalidCredentials(false);
      setError("Your session ended. Please sign in again.");
      setPhase("signed-out");
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, []);

  // Silent renewal while the user is working — no prompt, no reload.
  useEffect(() => {
    if (phase !== "signed-in") return;
    let lastActivityCheck = 0;
    let lastRefreshAttempt = 0;
    let refreshInFlight = false;

    const tryRefresh = async () => {
      const token = getToken();
      if (!token || !tokenNeedsRefresh(token) || refreshInFlight) return;
      const now = Date.now();
      if (now - lastRefreshAttempt < MIN_REFRESH_INTERVAL_MS) return;
      lastRefreshAttempt = now;
      refreshInFlight = true;
      try {
        await refreshAuthToken();
      } finally {
        refreshInFlight = false;
      }
    };

    const onActivity = () => {
      const now = Date.now();
      if (now - lastActivityCheck < ACTIVITY_THROTTLE_MS) return;
      lastActivityCheck = now;
      void tryRefresh();
    };

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, { passive: true });
    }
    const interval = window.setInterval(() => {
      if (!document.hidden) void tryRefresh();
    }, BACKGROUND_CHECK_MS);

    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, onActivity);
      }
      window.clearInterval(interval);
    };
  }, [phase]);

  const handleExternalLogin = useCallback(async (username: string, password: string) => {
    const attempt = await loginWithPassword(username, password);
    setInvalidCredentials(attempt.invalidCredentials);
    setError(attempt.error ?? "");
    if (attempt.user) setPhase("signed-in");
  }, []);

  const handleAdLogin = useCallback(async (username: string, password: string) => {
    const attempt = await loginWithAdPassword(username, password);
    setInvalidCredentials(attempt.invalidCredentials);
    setError(attempt.error ?? "");
    if (attempt.user) setPhase("signed-in");
  }, []);

  const handleRetryWindows = useCallback(() => {
    clearToken();
    void runBootstrap();
  }, [runBootstrap]);

  if (phase === "checking") {
    return (
      <div className="signin-screen">
        <div className="signin-checking">Checking your sign-in…</div>
      </div>
    );
  }

  if (phase === "signed-out") {
    if (mode.network === "internal") {
      return (
        <InternalSignInScreen
          onRetryWindows={handleRetryWindows}
          onAdLogin={handleAdLogin}
          invalidCredentials={invalidCredentials}
          error={error}
          showWindowsSignIn={mode.ntlm}
        />
      );
    }
    return (
      <SignInScreen
        onPasswordLogin={handleExternalLogin}
        invalidCredentials={invalidCredentials}
        error={error}
      />
    );
  }

  return <>{children}</>;
}
