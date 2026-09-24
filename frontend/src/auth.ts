/**
 * Sign-in against the auth-server (NTLM → AD → JWT), mirroring
 * bt-upload-app's `api/ad.js`.
 *
 * The JWT lives in localStorage and is attached to every /api request; the
 * backend's JwtAuthMiddleware rejects anything without it, so a user who
 * cancels the Windows prompt gets the app's own sign-in screen rather than a
 * usable app.
 *
 * localStorage rather than sessionStorage because sessionStorage dies with the
 * tab, which made every tab close a fresh sign-in. Staff on a proper intranet
 * hostname would be signed straight back in by the NTLM handshake and never
 * notice, but external accounts can never do that handshake, so for them the
 * re-prompt was unavoidable. The token is capped at JWT_EXPIRES (8h) by the
 * auth-server, so this persists a session for a workday, not indefinitely.
 */
import type { AuthUser } from "./types";

/** nginx proxies /auth/ to the auth-server container. */
const AUTH_BASE = "/auth";
const TOKEN_KEY = "mappingTool_jwt";
const LAST_EXTERNAL_KEY = "mappingTool_lastExternal";

/** Renew once less than this remains before expiry (active users stay in). */
const REFRESH_LEAD_MS = 60 * 60 * 1000;

/** Fired when a request comes back 401 so the gate can re-show sign-in. */
export const AUTH_EXPIRED_EVENT = "mapping-tool-auth-expired";

/** External (`app_users`) form. */
export const INVALID_CREDENTIALS_MESSAGE =
  "Invalid credentials. Use the username and password NDS issued you.";

/** Staff AD form on the NDS network. */
export const INVALID_AD_CREDENTIALS_MESSAGE =
  "Invalid credentials. Use your NDS employee ID and device password, or try Windows sign-in again.";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
  // A token left over from the pre-localStorage build would otherwise shadow
  // nothing but still sit in the tab; drop it so there is one source of truth.
  sessionStorage.removeItem(TOKEN_KEY);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
}

/** External partner sessions are `app_users`. Anything else is a staff Windows session. */
export function sessionSource(): "internal" | "external" {
  const token = getToken();
  const payload = token ? decodeJwtPayload(token) : null;
  return payload?.source === "external" ? "external" : "internal";
}

/** Drop the session. Internal stays on a logged-out page; external returns to the partner form. */
export function logout(): void {
  const source = sessionSource();
  clearToken();
  window.dispatchEvent(new CustomEvent(AUTH_LOGOUT_EVENT, { detail: { source } }));
}

export const AUTH_LOGOUT_EVENT = "mapping-tool-auth-logout";

function decodeJwtPayload(token: string): { exp?: number; source?: string } | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return null;
  }
}

/** True when the token should be renewed soon. */
export function tokenNeedsRefresh(token: string): boolean {
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return false;
  return payload.exp * 1000 - Date.now() < REFRESH_LEAD_MS;
}

/**
 * Sign-in must always resolve to a screen. Without this, an unreachable
 * auth-server leaves the proxy holding the request and the user staring at the
 * "checking…" splash.
 */
const AUTH_TIMEOUT_MS = 20000;

function authSignal(): AbortSignal | undefined {
  return typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(AUTH_TIMEOUT_MS)
    : undefined;
}

/** What the auth-server says this browser should attempt. */
export interface AuthMode {
  network: "internal" | "external";
  /** True only when the NTLM handshake is worth running for this client. */
  ntlm: boolean;
  /** True when external (database-backed) accounts are configured. */
  externalAccounts: boolean;
}

const EXTERNAL_MODE: AuthMode = { network: "external", ntlm: false, externalAccounts: true };

/**
 * Whether this page origin is worth attempting silent NTLM for.
 *
 * Loopback is always skipped: local Vite/docker on localhost is never in the
 * Windows Intranet zone, so a handshake there only produces the browser's
 * password box. App-server IPs (e.g. 192.168.0.21–24) are allowed once IT puts
 * them in the Intranet zone; outside-network clients are still blocked from
 * the handshake by auth-server `/api/auth/mode` (private CIDRs).
 *
 * Loopback still calls `/api/auth/mode` so staff on the NDS network see the
 * internal sign-in screen — only the NTLM handshake itself is suppressed.
 */
function pageCanDoSilentSso(): boolean {
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
    return false;
  }
  return true;
}

/**
 * Ask whether this client is inside the NDS network — inside means staff UI
 * (and NTLM when the page origin allows it). Anything unexpected — unreachable
 * auth-server, odd payload — is treated as outside, because the cost of
 * guessing wrong that way is a sign-in form, while guessing the other way is a
 * Windows password box shown to someone who could never answer it.
 */
export async function fetchAuthMode(): Promise<AuthMode> {
  const allowNtlm = pageCanDoSilentSso();
  try {
    const response = await fetch(`${AUTH_BASE}/api/auth/mode`, { signal: authSignal() });
    if (!response.ok) return EXTERNAL_MODE;
    const data = await response.json();
    return {
      network: data?.network === "internal" ? "internal" : "external",
      // Never attempt NTLM on loopback even when the server would allow it.
      ntlm: allowNtlm && data?.ntlm === true,
      externalAccounts: data?.externalAccounts !== false,
    };
  } catch {
    return EXTERNAL_MODE;
  }
}

export interface AuthAttempt {
  user: AuthUser | null;
  /** True only when AD actively rejected the credentials (or none were sent). */
  invalidCredentials: boolean;
  /** Set when the auth-server itself could not be reached / failed. */
  error?: string;
}

/** A timeout or a dead proxy reads as gibberish otherwise. */
function describeNetworkError(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return "The sign-in service did not respond. Please try again.";
  }
  return `Could not reach the sign-in service (${
    err instanceof Error ? err.message : String(err)
  }).`;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = await response.json();
    if (typeof body?.error === "string") return body.error;
    if (typeof body?.detail === "string") return body.detail;
  } catch {
    /* non-JSON body (e.g. the proxy's own 502 page) — describe it instead */
  }
  return `The sign-in service is unavailable (HTTP ${response.status}). Please try again, or tell IT if it persists.`;
}

/**
 * Browser NTLM handshake, validated against AD by express-ntlm — this is the
 * automatic sign-in for staff: the browser answers with the Windows session
 * already on the PC and nobody types anything.
 *
 * It is silent only when the browser treats this site as intranet (a trusted
 * hostname, or one in the AuthServerAllowlist policy). Anywhere else the browser
 * draws its own Windows password box first; cancelling it lands here as
 * `invalidCredentials`, and the app's sign-in screen takes over.
 */
export async function bootstrapAuth(): Promise<AuthAttempt> {
  try {
    const response = await fetch(`${AUTH_BASE}/api/auth/ntlm`, {
      credentials: "same-origin",
      signal: authSignal(),
    });
    if (response.ok) {
      const data = await response.json();
      if (data?.token) {
        setToken(data.token);
        return { user: data.user, invalidCredentials: false };
      }
    }
    clearToken();
    if (response.status === 401 || response.status === 403) {
      return { user: null, invalidCredentials: true };
    }
    return { user: null, invalidCredentials: false, error: await readError(response) };
  } catch (err) {
    clearToken();
    return { user: null, invalidCredentials: false, error: describeNetworkError(err) };
  }
}

/**
 * The sign-in form: external accounts in `app_users` only. A miss stays on the
 * sign-in screen (401) — no Active Directory password fallback. Staff use NTLM
 * or the internal AD form (`loginWithAdPassword`).
 */
export async function loginWithPassword(
  username: string,
  password: string,
): Promise<AuthAttempt> {
  try {
    const response = await fetch(`${AUTH_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
      signal: authSignal(),
    });
    if (response.ok) {
      const data = await response.json();
      if (data?.token) {
        setToken(data.token);
        const account = data.user;
        if (typeof account?.username === "string") {
          rememberExternalAccount({
            username: account.username,
            name: typeof account.name === "string" && account.name !== "" ? account.name : account.username,
          });
        }
        return { user: data.user, invalidCredentials: false };
      }
    }
    clearToken();
    if (response.status === 401) return { user: null, invalidCredentials: true };
    return { user: null, invalidCredentials: false, error: await readError(response) };
  } catch (err) {
    return { user: null, invalidCredentials: false, error: describeNetworkError(err) };
  }
}

/**
 * Staff fallback on the NDS network: employee ID + device password via AD bind.
 * The auth-server rejects this route for outside IPs (403).
 */
export async function loginWithAdPassword(
  username: string,
  password: string,
): Promise<AuthAttempt> {
  try {
    const response = await fetch(`${AUTH_BASE}/api/auth/login/ad`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
      signal: authSignal(),
    });
    if (response.ok) {
      const data = await response.json();
      if (data?.token) {
        setToken(data.token);
        return { user: data.user, invalidCredentials: false };
      }
    }
    clearToken();
    if (response.status === 401) return { user: null, invalidCredentials: true };
    return { user: null, invalidCredentials: false, error: await readError(response) };
  } catch (err) {
    return { user: null, invalidCredentials: false, error: describeNetworkError(err) };
  }
}

export interface ExternalMatch {
  username: string;
  name: string;
}

/** Last partner on this browser. Name only — never the password. */
export function rememberExternalAccount(account: ExternalMatch): void {
  localStorage.setItem(
    LAST_EXTERNAL_KEY,
    JSON.stringify({ username: account.username, name: account.name }),
  );
}

export function readRememberedExternal(): ExternalMatch | null {
  try {
    const raw = localStorage.getItem(LAST_EXTERNAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ExternalMatch>;
    if (typeof parsed.username !== "string" || parsed.username === "") return null;
    const name = typeof parsed.name === "string" && parsed.name !== "" ? parsed.name : parsed.username;
    return { username: parsed.username, name };
  } catch {
    return null;
  }
}

/**
 * Close `app_users` username for the partner "Is this you?" prompt.
 * Null when the typing is still early, ambiguous, or the lookup failed.
 * Display name only — this never checks Active Directory.
 */
export async function suggestExternalAccount(typed: string): Promise<ExternalMatch | null> {
  const q = typed.trim();
  if (!q) return null;
  try {
    const response = await fetch(
      `${AUTH_BASE}/api/auth/suggest?q=${encodeURIComponent(q)}`,
      { signal: authSignal() },
    );
    if (!response.ok) return null;
    const data = await response.json();
    const match = data?.match;
    if (typeof match?.username === "string" && typeof match?.name === "string") {
      return { username: match.username, name: match.name };
    }
    return null;
  } catch {
    return null;
  }
}

/** Silent renewal — no prompt, no reload. True when a new token was stored. */
export async function refreshAuthToken(): Promise<boolean> {
  const token = getToken();
  if (!token) return false;
  try {
    const response = await fetch(`${AUTH_BASE}/api/auth/refresh`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) return false;
    const data = await response.json();
    if (data?.token) {
      setToken(data.token);
      return true;
    }
  } catch {
    /* expired or unreachable — the next 401 re-opens the sign-in screen */
  }
  return false;
}

/** The profile behind the stored token, or null when it is missing/stale. */
export async function fetchAuthUser(): Promise<AuthUser | null> {
  const token = getToken();
  if (!token) return null;
  try {
    const response = await fetch(`${AUTH_BASE}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: authSignal(),
    });
    if (!response.ok) {
      clearToken();
      return null;
    }
    const data = await response.json();
    return data?.user ?? null;
  } catch {
    return null;
  }
}

/**
 * fetch() with the Bearer token attached. A 401 means the session died mid-use:
 * drop the token and let the gate take the screen back.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(input, { ...init, headers, credentials: "same-origin" });
  if (response.status === 401 && token && getToken() === token) {
    clearToken();
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  return response;
}
