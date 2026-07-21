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

/** Renew once less than this remains before expiry (active users stay in). */
const REFRESH_LEAD_MS = 60 * 60 * 1000;

/** Fired when a request comes back 401 so the gate can re-show sign-in. */
export const AUTH_EXPIRED_EVENT = "mapping-tool-auth-expired";

export const INVALID_CREDENTIALS_MESSAGE =
  "Invalid credentials. NDS staff sign in with their employee ID and device " +
  "password; everyone else uses the username and password NDS issued them.";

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

function decodeJwtPayload(token: string): { exp?: number } | null {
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
 * The browser's own Windows password box appears whenever a 401 carries
 * "WWW-Authenticate: NTLM" and the site is not in the Windows Intranet zone — a
 * host reached as localhost or a bare IP never qualifies, so the handshake there
 * can only ever produce that box, never the silent single sign-on it is meant
 * for. Skip it and let the app's own sign-in screen take the login instead.
 *
 * On a real intranet hostname this returns true and staff are signed in
 * automatically, which is the whole point of the handshake.
 */
function pageCanDoSilentSso(): boolean {
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") return false;
  // A bare IPv4 address is not in the Intranet zone either.
  return !/^\d+\.\d+\.\d+\.\d+$/.test(host);
}

/**
 * Ask whether this client is inside the NDS network — inside means staff, so
 * sign them in automatically with their Windows session instead of asking for
 * anything. Anything unexpected — unreachable auth-server, odd payload — is
 * treated as outside, because the cost of guessing wrong that way is a sign-in
 * form, while guessing the other way is a Windows password box shown to someone
 * who could never answer it.
 */
export async function fetchAuthMode(): Promise<AuthMode> {
  if (!pageCanDoSilentSso()) return EXTERNAL_MODE;
  try {
    const response = await fetch(`${AUTH_BASE}/api/auth/mode`, { signal: authSignal() });
    if (!response.ok) return EXTERNAL_MODE;
    const data = await response.json();
    return {
      network: data?.network === "internal" ? "internal" : "external",
      ntlm: data?.ntlm === true,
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
 * The sign-in form. One endpoint, two kinds of account: an external account from
 * the `app_users` table, or an NDS employee ID validated by an LDAP bind.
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
