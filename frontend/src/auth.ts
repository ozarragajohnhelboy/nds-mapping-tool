/**
 * Sign-in against the auth-server (NTLM → AD → JWT), mirroring
 * bt-upload-app's `api/ad.js`.
 *
 * The JWT lives in sessionStorage and is attached to every /api request; the
 * backend's JwtAuthMiddleware rejects anything without it, so a user who
 * cancels the Windows prompt gets the app's own sign-in screen rather than a
 * usable app.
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
  "Invalid credentials. Please sign in with your employee ID and device password.";

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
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
 * Browser NTLM handshake, validated against AD by express-ntlm.
 * Silent on domain-joined PCs; a native Windows prompt on a raw IP. Cancelling
 * that prompt lands here as `invalidCredentials`.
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

/** Manual fallback — employee ID + device password, verified by an LDAP bind. */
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
