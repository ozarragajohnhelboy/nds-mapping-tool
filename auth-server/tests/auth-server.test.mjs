import { describe, expect, it, vi, beforeAll, beforeEach, afterAll } from "vitest";
import { createRequire } from "node:module";

// auth-server.js exits at import time without these, and reads all of its config
// from the environment at module load — so set everything before requiring it.
process.env.JWT_SECRET = "test-secret";
process.env.AD_BIND_USER = "sa_app_ldap@ad.one-nds.net";
process.env.AD_BIND_PASSWORD = "bind-pw";
process.env.AD_BASE_DN = "DC=ad,DC=one-nds,DC=net";
process.env.AD_LDAP_URL = "ldap://ad.test:389";
process.env.JWT_REFRESH_GRACE_SEC = "900";

// The server is CommonJS, so vi.mock() cannot reach its require() calls. Patch
// the cached `ldapjs` and `./users` module objects instead — and do it before
// requiring auth-server.js, which destructures ./users at load time.
const require = createRequire(import.meta.url);
const request = require("supertest");
const jwt = require("jsonwebtoken");
const ldap = require("ldapjs");
const users = require("../users.js");

// ── ldapjs double ─────────────────────────────────────────────────────────────
// `ldapScript` decides how the next bind behaves, so a test can make AD accept,
// reject, or be unreachable.
const ldapScript = {
  bind: "ok", // "ok" | "invalid" | "unreachable"
  searchEntries: [],
  searchError: null,
};

ldap.createClient = () => {
  const handlers = {};
  const client = {
    on(event, fn) {
      handlers[event] = fn;
      return client;
    },
    unbind: vi.fn(),
    destroy: vi.fn(),
    bind(_dn, _pw, cb) {
      if (ldapScript.bind === "unreachable") {
        setImmediate(() => handlers.error?.(new Error("ECONNREFUSED")));
        return;
      }
      setImmediate(() => cb(ldapScript.bind === "ok" ? null : new Error("InvalidCredentialsError")));
    },
    search(_base, _opts, cb) {
      if (ldapScript.searchError) {
        setImmediate(() => cb(new Error(ldapScript.searchError)));
        return;
      }
      const res = {
        on(event, fn) {
          res[`_${event}`] = fn;
          return res;
        },
      };
      setImmediate(() => {
        cb(null, res);
        setImmediate(() => {
          for (const entry of ldapScript.searchEntries) res._searchEntry?.({ pojo: entry });
          res._end?.();
        });
      });
    },
  };
  return client;
};

// ── users.js double ───────────────────────────────────────────────────────────
const verifyExternalUser = vi.fn();
const recordSignIn = vi.fn();
const suggestExternalUser = vi.fn();
const isEnabled = vi.fn(() => true);
users.verifyExternalUser = verifyExternalUser;
users.recordSignIn = recordSignIn;
users.suggestExternalUser = suggestExternalUser;
users.isEnabled = isEnabled;

/** An AD search entry in the shape lookupAdUser() expects. */
const adEntry = (sam, displayName, mail) => ({
  attributes: [
    { type: "sAMAccountName", values: [sam] },
    { type: "displayName", values: [displayName] },
    { type: "mail", values: [mail] },
  ],
});

let app;

beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  ({ app } = require("../auth-server.js"));
});

afterAll(() => vi.restoreAllMocks());

beforeEach(() => {
  ldapScript.bind = "ok";
  ldapScript.searchEntries = [];
  ldapScript.searchError = null;
  verifyExternalUser.mockReset().mockResolvedValue({ status: "invalid" });
  recordSignIn.mockReset().mockResolvedValue(undefined);
  suggestExternalUser.mockReset().mockResolvedValue({ status: "ok", match: null });
  isEnabled.mockReset().mockReturnValue(true);
});

describe("GET /health", () => {
  it("reports the service name", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", service: "mapping-tool-auth-server" });
  });
});

describe("GET /api/auth/mode", () => {
  it("calls an address inside INTERNAL_NETWORKS internal, with NTLM on", async () => {
    const res = await request(app).get("/api/auth/mode").set("X-Real-IP", "10.168.0.5");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ network: "internal", ntlm: true, clientIp: "10.168.0.5" });
  });

  it("calls an outside address external, with NTLM off", async () => {
    const res = await request(app).get("/api/auth/mode").set("X-Real-IP", "8.8.8.8");
    expect(res.body).toMatchObject({ network: "external", ntlm: false, clientIp: "8.8.8.8" });
  });

  it("does not treat the HTTPS reverse proxy as an internal client", async () => {
    const res = await request(app)
      .get("/api/auth/mode")
      .set("X-Real-IP", "192.168.0.1")
      .set("X-Forwarded-For", "8.8.8.8");
    expect(res.body).toMatchObject({ network: "external", ntlm: false, clientIp: "8.8.8.8" });
  });

  it("fails closed to external when only the reverse-proxy address is visible", async () => {
    const res = await request(app).get("/api/auth/mode").set("X-Real-IP", "192.168.0.1");
    expect(res.body).toMatchObject({ network: "external", ntlm: false, clientIp: "" });
  });

  it("reports whether external accounts are configured", async () => {
    isEnabled.mockReturnValue(false);
    const res = await request(app).get("/api/auth/mode").set("X-Real-IP", "8.8.8.8");
    expect(res.body.externalAccounts).toBe(false);
  });
});

describe("GET /api/auth/suggest", () => {
  it("returns a close external display name and nothing else", async () => {
    suggestExternalUser.mockResolvedValue({
      status: "ok",
      match: { username: "acme.jsmith", name: "John Smith" },
    });
    const res = await request(app).get("/api/auth/suggest").query({ q: "acme.jsm" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ match: { username: "acme.jsmith", name: "John Smith" } });
    expect(suggestExternalUser).toHaveBeenCalledWith("acme.jsm");
  });

  it("returns no match when the typing is not close enough", async () => {
    const res = await request(app).get("/api/auth/suggest").query({ q: "ac" });
    expect(res.body).toEqual({ match: null });
  });
});

describe("POST /api/auth/login", () => {
  it("requires both fields", async () => {
    for (const body of [{}, { username: "u" }, { password: "p" }]) {
      const res = await request(app).post("/api/auth/login").send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/required/i);
    }
  });

  it("signs in an external account from app_users", async () => {
    const user = { username: "partner", name: "Partner Co", email: "", source: "external" };
    verifyExternalUser.mockResolvedValue({ status: "ok", user });

    const res = await request(app).post("/api/auth/login").send({ username: "partner", password: "pw" });
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual(user);
    expect(jwt.verify(res.body.token, "test-secret")).toMatchObject({
      username: "partner",
      source: "external",
    });
    expect(recordSignIn).toHaveBeenCalledWith(user);
  });

  it("rejects unknown or wrong credentials without trying AD", async () => {
    verifyExternalUser.mockResolvedValue({ status: "invalid" });
    ldapScript.bind = "ok"; // would succeed if AD were consulted — it must not be

    const res = await request(app).post("/api/auth/login").send({ username: "nds-26013", password: "pw" });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid credentials.");
    expect(recordSignIn).not.toHaveBeenCalled();
  });

  it("returns 502 when app_users is unreachable", async () => {
    verifyExternalUser.mockResolvedValue({ status: "unavailable", detail: "db down" });
    const res = await request(app).post("/api/auth/login").send({ username: "who", password: "pw" });
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("Sign-in service temporarily unavailable.");
  });
});

describe("POST /api/auth/login/ad", () => {
  it("rejects clients outside INTERNAL_NETWORKS", async () => {
    const res = await request(app)
      .post("/api/auth/login/ad")
      .set("X-Real-IP", "8.8.8.8")
      .send({ username: "nds-26013", password: "pw" });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/NDS network/i);
  });

  it("rejects the HTTPS reverse proxy itself so AD bind is not reachable from the internet", async () => {
    const res = await request(app)
      .post("/api/auth/login/ad")
      .set("X-Real-IP", "192.168.0.1")
      .send({ username: "nds-26013", password: "pw" });
    expect(res.status).toBe(403);
  });

  it("requires both fields for intranet clients", async () => {
    const res = await request(app)
      .post("/api/auth/login/ad")
      .set("X-Real-IP", "10.1.2.3")
      .send({ username: "nds-26013" });
    expect(res.status).toBe(400);
  });

  it("signs in an AD account from an intranet IP", async () => {
    ldapScript.searchEntries = [adEntry("nds-26013", "Gabriel Ayra Reyes", "g@one-nds.net")];

    const res = await request(app)
      .post("/api/auth/login/ad")
      .set("X-Real-IP", "10.1.2.3")
      .send({ username: "nds-26013", password: "pw" });

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      username: "nds-26013",
      name: "Gabriel Ayra Reyes",
      email: "g@one-nds.net",
    });
    expect(jwt.verify(res.body.token, "test-secret").source).toBe("ad");
    expect(recordSignIn).toHaveBeenCalled();
  });

  it("rejects wrong AD credentials", async () => {
    ldapScript.bind = "invalid";
    const res = await request(app)
      .post("/api/auth/login/ad")
      .set("X-Real-IP", "192.168.1.10")
      .send({ username: "nds-26013", password: "bad" });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid credentials.");
  });

  it("returns 502 when AD is unreachable", async () => {
    ldapScript.bind = "unreachable";
    const res = await request(app)
      .post("/api/auth/login/ad")
      .set("X-Real-IP", "10.1.2.3")
      .send({ username: "nds-26013", password: "pw" });
    expect(res.status).toBe(502);
    expect(res.body.error).toBe("AD connection failed.");
  });
});

describe("GET /api/auth/me", () => {
  it("returns the profile behind a valid token", async () => {
    const token = jwt.sign({ username: "u", name: "U", email: "u@x", source: "ad" }, "test-secret", {
      expiresIn: "1h",
    });
    const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ username: "u", name: "U", email: "u@x", source: "ad" });
  });

  it("401s without a token", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("No token.");
  });

  it("401s on a token signed with the wrong secret", async () => {
    const token = jwt.sign({ username: "u" }, "not-the-secret");
    const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid or expired token.");
  });
});

describe("POST /api/auth/refresh", () => {
  it("401s without a token", async () => {
    const res = await request(app).post("/api/auth/refresh");
    expect(res.status).toBe(401);
  });

  it("issues a fresh token for a still-valid one", async () => {
    const token = jwt.sign({ username: "u", name: "U", email: "", source: "ad" }, "test-secret", {
      expiresIn: "1h",
    });
    const res = await request(app).post("/api/auth/refresh").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(jwt.verify(res.body.token, "test-secret").username).toBe("u");
  });

  it("renews a token that expired inside the grace window", async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = jwt.sign(
      { username: "u", name: "U", email: "", source: "external", iat: now - 200, exp: now - 100 },
      "test-secret",
    );
    const res = await request(app).post("/api/auth/refresh").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    // The source survives the refresh so the UI keeps labelling the account.
    expect(res.body.user.source).toBe("external");
  });

  it("refuses a token that expired past the grace window", async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = jwt.sign({ username: "u", iat: now - 5000, exp: now - 4000 }, "test-secret");
    const res = await request(app).post("/api/auth/refresh").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Token expired.");
  });

  it("refuses a token with a bad signature", async () => {
    const token = jwt.sign({ username: "u" }, "not-the-secret");
    const res = await request(app).post("/api/auth/refresh").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid token.");
  });

  it("refuses a token whose payload carries no username", async () => {
    const token = jwt.sign({ name: "nobody" }, "test-secret", { expiresIn: "1h" });
    const res = await request(app).post("/api/auth/refresh").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Invalid token payload.");
  });
});

describe("GET /api/auth/ntlm", () => {
  it("refuses the handshake for a client outside the NDS network", async () => {
    const res = await request(app).get("/api/auth/ntlm").set("X-Real-IP", "8.8.8.8");
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/NDS network/i);
    expect(res.headers["www-authenticate"]).toBeUndefined();
  });

  it("refuses the handshake when the only address is a proxy hop", async () => {
    const res = await request(app).get("/api/auth/ntlm");
    expect(res.status).toBe(403);
  });

  it("challenges an intranet client that sent no NTLM header", async () => {
    const res = await request(app).get("/api/auth/ntlm").set("X-Real-IP", "10.1.2.3");
    expect(res.status).toBe(401);
    expect(res.headers["www-authenticate"]).toMatch(/NTLM/i);
  });
});
