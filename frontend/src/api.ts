import type { AppConfig, CsvRow, CurrentUser, Pin, ServerPin } from "./types";

async function fail(response: Response): Promise<never> {
  let detail = `${response.status} ${response.statusText}`;
  try {
    const body = await response.json();
    if (typeof body?.detail === "string") detail = body.detail;
  } catch {
    /* non-JSON error body — keep the status text */
  }
  throw new Error(detail);
}

export async function fetchConfig(): Promise<AppConfig> {
  const response = await fetch("/api/config");
  if (!response.ok) await fail(response);
  return response.json();
}

export async function parseFile(
  file: File,
): Promise<{ pins: ServerPin[]; fileName: string; skipped: number }> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch("/api/parse", { method: "POST", body: form });
  if (!response.ok) await fail(response);
  return response.json();
}

export async function parseCsvFile(file: File): Promise<{ rows: CsvRow[] }> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch("/api/parse-csv", { method: "POST", body: form });
  if (!response.ok) await fail(response);
  return response.json();
}

export async function generateKmz(
  pins: Pin[],
  region: string,
  fileName: string,
): Promise<Blob> {
  const response = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pins, region, fileName }),
  });
  if (!response.ok) await fail(response);
  return response.blob();
}

/**
 * Auto-detect the signed-in Windows user (NTLM + LDAP, as in bt-upload-app).
 *
 * Two-step, quiet-first so no credential dialog ever pops on machines that
 * can't do seamless SSO:
 *   1. GET /api/me?challenge=0 — never sends an NTLM challenge. Returns an
 *      existing session-cookie identity, or the WINDOWS_USER fallback. On a
 *      domain PC that already handshook today, this alone answers.
 *   2. Only if step 1 is anonymous, GET /api/me — this *does* challenge, so
 *      the browser runs the NTLM handshake. Silent on domain-joined Windows
 *      PCs (intranet zone); elsewhere the browser may show its own prompt,
 *      which the user can dismiss — the app still works either way.
 * Never throws; null = unknown user (the sidebar chip simply hides).
 */
export async function fetchCurrentUser(): Promise<CurrentUser | null> {
  const probe = async (path: string): Promise<CurrentUser | null> => {
    const response = await fetch(path, { credentials: "same-origin" });
    if (!response.ok) return null;
    const user: CurrentUser = await response.json();
    return user.authenticated ? user : null;
  };
  try {
    return (await probe("/api/me?challenge=0")) ?? (await probe("/api/me"));
  } catch {
    return null;
  }
}

/** Fire-and-forget usage ping (replaces the macro's Firebase logging). */
export function postUsage(name: string | null): void {
  fetch("/api/usage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  }).catch(() => {
    /* best-effort only */
  });
}
