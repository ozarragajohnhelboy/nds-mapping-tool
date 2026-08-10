import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_EXPIRED_EVENT,
  authFetch,
  bootstrapAuth,
  clearToken,
  fetchAuthMode,
  fetchAuthUser,
  getToken,
  loginWithAdPassword,
  loginWithPassword,
  refreshAuthToken,
  setToken,
  tokenNeedsRefresh,
} from "./auth";

const TOKEN_KEY = "mappingTool_jwt";

/** A minimal Response stand-in — only what auth.ts actually reads. */
function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}): Response {
  const status = init.status ?? (init.ok === false ? 500 : 200);
  return {
    ok: init.ok ?? status < 400,
    status,
    json: async () => body,
  } as Response;
}

function nonJsonResponse(status: number): Response {
  return {
    ok: false,
    status,
    json: async () => {
      throw new SyntaxError("Unexpected token < in JSON");
    },
  } as unknown as Response;
}

/** A JWT-shaped string whose payload decodes to `payload` (signature is fake). */
function fakeJwt(payload: Record<string, unknown>): string {
  const b64 = btoa(JSON.stringify(payload)).replace(/\+/g, "-").replace(/\//g, "_");
  return `header.${b64}.signature`;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  // Loopback still calls /api/auth/mode (for internal vs external UI); only NTLM
  // is forced off. Tests that need a non-loopback host setHostname(...).
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** jsdom's location is read-only; this swaps in a hostname for one test. */
function setHostname(hostname: string) {
  vi.spyOn(window, "location", "get").mockReturnValue({
    ...window.location,
    hostname,
  } as Location);
}

describe("token storage", () => {
  it("round-trips the token through localStorage", () => {
    expect(getToken()).toBeNull();
    setToken("abc");
    expect(getToken()).toBe("abc");
    expect(localStorage.getItem(TOKEN_KEY)).toBe("abc");
    clearToken();
    expect(getToken()).toBeNull();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  // The whole point of the change: sessionStorage died with the tab, so every
  // tab close became a fresh sign-in.
  it("survives a tab close", () => {
    setToken("abc");
    sessionStorage.clear(); // what closing the tab does
    expect(getToken()).toBe("abc");
  });

  it("ignores a token left behind by the pre-localStorage build", () => {
    sessionStorage.setItem(TOKEN_KEY, "stale");
    expect(getToken()).toBeNull();
    setToken("fresh");
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(getToken()).toBe("fresh");
  });
});

describe("tokenNeedsRefresh", () => {
  it("is true once less than an hour remains", () => {
    const exp = Math.floor(Date.now() / 1000) + 30 * 60;
    expect(tokenNeedsRefresh(fakeJwt({ exp }))).toBe(true);
  });

  it("is false while more than an hour remains", () => {
    const exp = Math.floor(Date.now() / 1000) + 4 * 60 * 60;
    expect(tokenNeedsRefresh(fakeJwt({ exp }))).toBe(false);
  });

  it("is true for an already-expired token", () => {
    const exp = Math.floor(Date.now() / 1000) - 60;
    expect(tokenNeedsRefresh(fakeJwt({ exp }))).toBe(true);
  });

  it("is false when the token carries no exp or cannot be decoded", () => {
    expect(tokenNeedsRefresh(fakeJwt({ username: "u" }))).toBe(false);
    expect(tokenNeedsRefresh("not-a-jwt")).toBe(false);
    expect(tokenNeedsRefresh("header.!!!not-base64!!!.sig")).toBe(false);
    expect(tokenNeedsRefresh("")).toBe(false);
  });
});

describe("fetchAuthMode", () => {
  it("asks the auth-server on localhost but never enables NTLM there", async () => {
    setHostname("localhost");
    fetchMock.mockResolvedValue(
      jsonResponse({ network: "internal", ntlm: true, externalAccounts: true }),
    );
    await expect(fetchAuthMode()).resolves.toEqual({
      network: "internal",
      ntlm: false,
      externalAccounts: true,
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/auth/api/auth/mode");
  });

  it("asks the auth-server on an intranet-zoned bare IP", async () => {
    setHostname("192.168.0.21");
    fetchMock.mockResolvedValue(
      jsonResponse({ network: "internal", ntlm: true, externalAccounts: true }),
    );
    await expect(fetchAuthMode()).resolves.toEqual({
      network: "internal",
      ntlm: true,
      externalAccounts: true,
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/auth/api/auth/mode");
  });

  it("still skips the handshake when the auth-server says the client is outside", async () => {
    setHostname("192.168.0.21");
    fetchMock.mockResolvedValue(
      jsonResponse({ network: "external", ntlm: false, externalAccounts: true }),
    );
    await expect(fetchAuthMode()).resolves.toEqual({
      network: "external",
      ntlm: false,
      externalAccounts: true,
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it("asks the auth-server on a real hostname", async () => {
    setHostname("mapping.one-nds.net");
    fetchMock.mockResolvedValue(
      jsonResponse({ network: "internal", ntlm: true, externalAccounts: true }),
    );
    await expect(fetchAuthMode()).resolves.toEqual({
      network: "internal",
      ntlm: true,
      externalAccounts: true,
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/auth/api/auth/mode");
  });

  it("treats anything unexpected as 'outside the network'", async () => {
    setHostname("mapping.one-nds.net");

    fetchMock.mockResolvedValue(jsonResponse({}, { ok: false, status: 502 }));
    await expect(fetchAuthMode()).resolves.toMatchObject({ network: "external", ntlm: false });

    fetchMock.mockResolvedValue(jsonResponse({ network: "sideways", ntlm: "yes" }));
    await expect(fetchAuthMode()).resolves.toMatchObject({ network: "external", ntlm: false });

    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(fetchAuthMode()).resolves.toMatchObject({ network: "external", ntlm: false });
  });

  it("only reports external accounts off when the server says so explicitly", async () => {
    setHostname("mapping.one-nds.net");
    fetchMock.mockResolvedValue(jsonResponse({ network: "internal", externalAccounts: false }));
    await expect(fetchAuthMode()).resolves.toMatchObject({ externalAccounts: false });
  });
});

describe("bootstrapAuth", () => {
  it("stores the token and returns the user on success", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ token: "jwt-123", user: { username: "u" } }));
    const result = await bootstrapAuth();
    expect(result).toEqual({ user: { username: "u" }, invalidCredentials: false });
    expect(getToken()).toBe("jwt-123");
  });

  it("reports invalid credentials on 401 and 403", async () => {
    for (const status of [401, 403]) {
      setToken("stale");
      fetchMock.mockResolvedValue(jsonResponse({ error: "nope" }, { status }));
      await expect(bootstrapAuth()).resolves.toEqual({ user: null, invalidCredentials: true });
      expect(getToken()).toBeNull();
    }
  });

  it("surfaces the server's error message on any other failure", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "AD connection failed." }, { status: 502 }));
    await expect(bootstrapAuth()).resolves.toEqual({
      user: null,
      invalidCredentials: false,
      error: "AD connection failed.",
    });
  });

  it("falls back to `detail`, then to a generic message, for other error shapes", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: "boom" }, { status: 500 }));
    await expect(bootstrapAuth()).resolves.toMatchObject({ error: "boom" });

    fetchMock.mockResolvedValue(nonJsonResponse(502));
    await expect(bootstrapAuth()).resolves.toMatchObject({
      error: expect.stringContaining("HTTP 502"),
    });
  });

  it("treats a 200 with no token as a failure", async () => {
    setToken("stale");
    fetchMock.mockResolvedValue(jsonResponse({ user: { username: "u" } }));
    const result = await bootstrapAuth();
    expect(result.user).toBeNull();
    expect(getToken()).toBeNull();
  });

  it("explains a timeout in plain language", async () => {
    const timeout = new Error("aborted");
    timeout.name = "TimeoutError";
    fetchMock.mockRejectedValue(timeout);
    await expect(bootstrapAuth()).resolves.toMatchObject({
      error: "The sign-in service did not respond. Please try again.",
    });
  });

  it("describes any other network failure", async () => {
    fetchMock.mockRejectedValue(new Error("Failed to fetch"));
    await expect(bootstrapAuth()).resolves.toMatchObject({
      error: "Could not reach the sign-in service (Failed to fetch).",
    });
  });
});

describe("loginWithPassword", () => {
  it("posts the credentials as JSON and stores the token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ token: "jwt-abc", user: { username: "partner" } }));
    const result = await loginWithPassword("partner", "pw");

    expect(result).toEqual({ user: { username: "partner" }, invalidCredentials: false });
    expect(getToken()).toBe("jwt-abc");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/auth/api/auth/login");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ username: "partner", password: "pw" });
  });

  it("reports invalid credentials on 401 and drops any stale token", async () => {
    setToken("stale");
    fetchMock.mockResolvedValue(jsonResponse({ error: "Invalid credentials." }, { status: 401 }));
    await expect(loginWithPassword("u", "bad")).resolves.toEqual({
      user: null,
      invalidCredentials: true,
    });
    expect(getToken()).toBeNull();
  });

  it("distinguishes a service failure from a wrong password", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "AD connection failed." }, { status: 502 }));
    await expect(loginWithPassword("u", "pw")).resolves.toEqual({
      user: null,
      invalidCredentials: false,
      error: "AD connection failed.",
    });
  });

  it("reports a network failure rather than throwing", async () => {
    fetchMock.mockRejectedValue(new Error("Failed to fetch"));
    await expect(loginWithPassword("u", "pw")).resolves.toMatchObject({
      invalidCredentials: false,
      error: expect.stringContaining("Could not reach"),
    });
  });
});

describe("loginWithAdPassword", () => {
  it("posts to the AD login route and stores the token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ token: "jwt-ad", user: { username: "nds-26013" } }));
    const result = await loginWithAdPassword("nds-26013", "pw");

    expect(result).toEqual({ user: { username: "nds-26013" }, invalidCredentials: false });
    expect(getToken()).toBe("jwt-ad");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/auth/api/auth/login/ad");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ username: "nds-26013", password: "pw" });
  });

  it("reports invalid credentials on 401", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Invalid credentials." }, { status: 401 }));
    await expect(loginWithAdPassword("nds-26013", "bad")).resolves.toEqual({
      user: null,
      invalidCredentials: true,
    });
  });

  it("surfaces a 403 from outside the NDS network", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: "AD sign-in is only available on the NDS network." }, { status: 403 }),
    );
    await expect(loginWithAdPassword("nds-26013", "pw")).resolves.toEqual({
      user: null,
      invalidCredentials: false,
      error: "AD sign-in is only available on the NDS network.",
    });
  });
});

describe("refreshAuthToken", () => {
  it("is a no-op without a stored token", async () => {
    await expect(refreshAuthToken()).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stores the renewed token", async () => {
    setToken("old");
    fetchMock.mockResolvedValue(jsonResponse({ token: "new" }));
    await expect(refreshAuthToken()).resolves.toBe(true);
    expect(getToken()).toBe("new");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer old");
  });

  it("keeps the old token when the refresh is refused or fails", async () => {
    setToken("old");
    fetchMock.mockResolvedValue(jsonResponse({ error: "Token expired." }, { status: 401 }));
    await expect(refreshAuthToken()).resolves.toBe(false);

    fetchMock.mockResolvedValue(jsonResponse({}));
    await expect(refreshAuthToken()).resolves.toBe(false);

    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(refreshAuthToken()).resolves.toBe(false);

    expect(getToken()).toBe("old");
  });
});

describe("fetchAuthUser", () => {
  it("returns null without a stored token", async () => {
    await expect(fetchAuthUser()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the profile behind the token", async () => {
    setToken("jwt");
    fetchMock.mockResolvedValue(jsonResponse({ user: { username: "u", name: "U", email: "" } }));
    await expect(fetchAuthUser()).resolves.toEqual({ username: "u", name: "U", email: "" });
  });

  it("drops the token when the server rejects it", async () => {
    setToken("stale");
    fetchMock.mockResolvedValue(jsonResponse({}, { status: 401 }));
    await expect(fetchAuthUser()).resolves.toBeNull();
    expect(getToken()).toBeNull();
  });

  it("returns null — keeping the token — when the request fails outright", async () => {
    setToken("jwt");
    fetchMock.mockRejectedValue(new Error("offline"));
    await expect(fetchAuthUser()).resolves.toBeNull();
    expect(getToken()).toBe("jwt");
  });

  it("returns null when the payload carries no user", async () => {
    setToken("jwt");
    fetchMock.mockResolvedValue(jsonResponse({}));
    await expect(fetchAuthUser()).resolves.toBeNull();
  });
});

describe("authFetch", () => {
  it("attaches the bearer token", async () => {
    setToken("jwt");
    fetchMock.mockResolvedValue(jsonResponse({}));
    await authFetch("/api/config");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/config");
    expect(init.headers.get("Authorization")).toBe("Bearer jwt");
    expect(init.credentials).toBe("same-origin");
  });

  it("sends no Authorization header when there is no token", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await authFetch("/api/config");
    expect(fetchMock.mock.calls[0][1].headers.get("Authorization")).toBeNull();
  });

  it("preserves the caller's own headers and init", async () => {
    setToken("jwt");
    fetchMock.mockResolvedValue(jsonResponse({}));
    await authFetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe("POST");
    expect(init.headers.get("Content-Type")).toBe("application/json");
    expect(init.headers.get("Authorization")).toBe("Bearer jwt");
  });

  it("clears the token and announces expiry on a 401", async () => {
    setToken("jwt");
    const onExpired = vi.fn();
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    fetchMock.mockResolvedValue(jsonResponse({}, { status: 401 }));

    const response = await authFetch("/api/config");

    expect(response.status).toBe(401);
    expect(getToken()).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
    window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  });

  it("does not announce expiry for an anonymous 401", async () => {
    const onExpired = vi.fn();
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    fetchMock.mockResolvedValue(jsonResponse({}, { status: 401 }));

    await authFetch("/api/config");

    expect(onExpired).not.toHaveBeenCalled();
    window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  });

  it("does not announce expiry when another call already replaced the token", async () => {
    setToken("jwt");
    const onExpired = vi.fn();
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    // A concurrent refresh lands between the request and its 401.
    fetchMock.mockImplementation(async () => {
      setToken("newer-jwt");
      return jsonResponse({}, { status: 401 });
    });

    await authFetch("/api/config");

    expect(onExpired).not.toHaveBeenCalled();
    expect(getToken()).toBe("newer-jwt");
    window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  });

  it("passes a successful response straight through", async () => {
    setToken("jwt");
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    const response = await authFetch("/api/config");
    expect(response.ok).toBe(true);
    expect(getToken()).toBe("jwt");
  });
});
