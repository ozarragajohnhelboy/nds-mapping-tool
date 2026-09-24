import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { createRequire } from "node:module";

// users.js is CommonJS, so vi.mock() cannot reach its require() calls. Patch the
// `pg` module object in Node's own require cache instead — users.js reads
// `Pool` off that same cached object.
const require = createRequire(import.meta.url);
const pg = require("pg");
const bcrypt = require("bcryptjs");

const query = vi.fn();
const on = vi.fn();
let poolOptions = null;
let poolsCreated = 0;

pg.Pool = function FakePool(options) {
  poolOptions = options;
  poolsCreated += 1;
  return { query, on };
};

const USERS_PATH = require.resolve("../users.js");

/**
 * users.js captures DATABASE_URL and DB_SCHEMA at module load, so each test
 * loads a fresh copy with the environment it wants.
 */
function loadUsers({ databaseUrl = "postgres://u:p@db:5432/app", schema } = {}) {
  delete require.cache[USERS_PATH];
  query.mockReset();
  on.mockReset();
  poolOptions = null;
  poolsCreated = 0;
  if (databaseUrl) process.env.DATABASE_URL = databaseUrl;
  else delete process.env.DATABASE_URL;
  if (schema) process.env.DB_SCHEMA = schema;
  else delete process.env.DB_SCHEMA;
  return require("../users.js");
}

const originalEnv = { ...process.env };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...originalEnv };
});

describe("isEnabled", () => {
  it("is true when DATABASE_URL is set", () => {
    expect(loadUsers().isEnabled()).toBe(true);
  });

  it("is false when DATABASE_URL is unset or blank", () => {
    expect(loadUsers({ databaseUrl: null }).isEnabled()).toBe(false);
    expect(loadUsers({ databaseUrl: "   " }).isEnabled()).toBe(false);
  });
});

describe("getPool", () => {
  it("returns null when the table is not configured", () => {
    const users = loadUsers({ databaseUrl: null });
    expect(users.getPool()).toBeNull();
    expect(poolsCreated).toBe(0);
  });

  it("builds the pool once and reuses it", () => {
    const users = loadUsers();
    expect(users.getPool()).toBe(users.getPool());
    expect(poolsCreated).toBe(1);
  });

  it("pins the search path to DB_SCHEMA", () => {
    loadUsers({ schema: "mapping" }).getPool();
    expect(poolOptions.options).toBe("-c search_path=mapping");
  });

  it("defaults the search path to public", () => {
    loadUsers().getPool();
    expect(poolOptions.options).toBe("-c search_path=public");
  });

  it("registers an error handler so a dropped client cannot kill the process", () => {
    loadUsers().getPool();
    expect(on).toHaveBeenCalledWith("error", expect.any(Function));
    const handler = on.mock.calls.find((c) => c[0] === "error")[1];
    expect(() => handler(new Error("boom"))).not.toThrow();
  });
});

describe("verifyExternalUser", () => {
  // Real bcrypt, at a low cost so the tests stay fast.
  const HASH = bcrypt.hashSync("secret", 4);

  it("reports unavailable when the table is not configured", async () => {
    const users = loadUsers({ databaseUrl: null });
    await expect(users.verifyExternalUser("a", "b")).resolves.toEqual({
      status: "unavailable",
      detail: "DATABASE_URL not set",
    });
  });

  it("rejects a blank username or password without touching the database", async () => {
    const users = loadUsers();
    await expect(users.verifyExternalUser("", "pw")).resolves.toEqual({ status: "invalid" });
    await expect(users.verifyExternalUser("someone", "")).resolves.toEqual({ status: "invalid" });
    expect(query).not.toHaveBeenCalled();
  });

  it("looks the account up by lower-cased, trimmed username", async () => {
    const users = loadUsers();
    query.mockResolvedValue({ rows: [] });
    await users.verifyExternalUser("  PartNER  ", "pw");
    expect(query.mock.calls[0][1]).toEqual(["partner"]);
  });

  it("only considers external rows that actually have a password", async () => {
    const users = loadUsers();
    query.mockResolvedValue({ rows: [] });
    await users.verifyExternalUser("partner", "pw");
    const sql = query.mock.calls[0][0];
    expect(sql).toContain("source = 'external'");
    expect(sql).toContain("password_hash IS NOT NULL");
  });

  it("returns the user on a correct password", async () => {
    const users = loadUsers();
    query.mockResolvedValue({
      rows: [{ username: "partner", password_hash: HASH, display_name: "Partner Co" }],
    });
    await expect(users.verifyExternalUser("partner", "secret")).resolves.toEqual({
      status: "ok",
      user: { username: "partner", name: "Partner Co", email: "", source: "external" },
    });
  });

  it("falls back to the username when the row has no display name", async () => {
    const users = loadUsers();
    query.mockResolvedValue({
      rows: [{ username: "partner", password_hash: HASH, display_name: null }],
    });
    const result = await users.verifyExternalUser("partner", "secret");
    expect(result.user.name).toBe("partner");
  });

  it("returns invalid on a wrong password", async () => {
    const users = loadUsers();
    query.mockResolvedValue({
      rows: [{ username: "partner", password_hash: HASH, display_name: "Partner Co" }],
    });
    await expect(users.verifyExternalUser("partner", "wrong")).resolves.toEqual({
      status: "invalid",
    });
  });

  it("returns invalid when there is no such account", async () => {
    const users = loadUsers();
    query.mockResolvedValue({ rows: [] });
    await expect(users.verifyExternalUser("nobody", "secret")).resolves.toEqual({
      status: "invalid",
    });
  });

  it("treats a malformed stored hash as a failed sign-in", async () => {
    const users = loadUsers();
    query.mockResolvedValue({
      rows: [{ username: "partner", password_hash: "not-a-bcrypt-hash", display_name: "P" }],
    });
    await expect(users.verifyExternalUser("partner", "secret")).resolves.toEqual({
      status: "invalid",
    });
  });

  it("reports unavailable — not invalid — when the query fails", async () => {
    const users = loadUsers();
    query.mockRejectedValue(new Error("connection refused"));
    await expect(users.verifyExternalUser("partner", "secret")).resolves.toEqual({
      status: "unavailable",
      detail: "connection refused",
    });
  });
});

describe("recordSignIn", () => {
  it("does nothing when the table is not configured", async () => {
    const users = loadUsers({ databaseUrl: null });
    await users.recordSignIn({ username: "u" });
    expect(query).not.toHaveBeenCalled();
  });

  it("ignores an external user with no usable username", async () => {
    const users = loadUsers();
    await users.recordSignIn({ username: "   ", source: "external" });
    await users.recordSignIn({ source: "external" });
    await users.recordSignIn(null);
    expect(query).not.toHaveBeenCalled();
  });

  it("stamps the time on the external account's row", async () => {
    const users = loadUsers();
    query.mockResolvedValue({ rows: [] });
    await users.recordSignIn({ username: "Partner", name: "Partner Co", source: "external" });
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("UPDATE app_users SET last_login_at");
    expect(sql).toContain("source = 'external'");
    expect(sql).not.toContain("INSERT");
    expect(params).toEqual(["partner"]);
  });

  it("writes nothing for a staff sign-in — app_users is external-only", async () => {
    const users = loadUsers();
    query.mockResolvedValue({ rows: [] });
    await users.recordSignIn({ username: "NDS-26013", name: "Gabriel Ayra Reyes", source: "ad" });
    // No source at all is the shape the NTLM/AD routes pass — also staff.
    await users.recordSignIn({ username: "NDS-26013", name: "Gabriel Ayra Reyes" });
    expect(query).not.toHaveBeenCalled();
  });

  it("swallows a database error — signing in must not fail because the stamp did", async () => {
    const users = loadUsers();
    query.mockRejectedValue(new Error("table missing"));
    await expect(
      users.recordSignIn({ username: "u", source: "external" })
    ).resolves.toBeUndefined();
  });
});

describe("pickCloseExternalAccount", () => {
  const john = { username: "acme.jsmith", display_name: "John Smith" };
  const jane = { username: "acme.jones", display_name: "Jane Jones" };

  it("names the account once the typed prefix covers most of one username", () => {
    const { pickCloseExternalAccount } = loadUsers();
    expect(pickCloseExternalAccount("acme.jsm", [john])).toEqual({
      username: "acme.jsmith",
      name: "John Smith",
    });
  });

  it("names the account at about 60 percent of one username", () => {
    const { pickCloseExternalAccount } = loadUsers();
    // acme.jsmith is 11 characters; 7 typed is just over 60 percent.
    expect(pickCloseExternalAccount("acme.js", [john])).toEqual({
      username: "acme.jsmith",
      name: "John Smith",
    });
  });

  it("stays silent on the first letters", () => {
    const { pickCloseExternalAccount } = loadUsers();
    expect(pickCloseExternalAccount("a", [john])).toBeNull();
    expect(pickCloseExternalAccount("acme", [john])).toBeNull();
    expect(pickCloseExternalAccount("acme.j", [john])).toBeNull();
  });

  it("stays silent when two usernames are still both possible", () => {
    const { pickCloseExternalAccount } = loadUsers();
    expect(pickCloseExternalAccount("acme.", [john, jane])).toBeNull();
  });

  it("names a short username only when it is complete", () => {
    const { pickCloseExternalAccount } = loadUsers();
    const bob = { username: "bob", display_name: "Bob" };
    expect(pickCloseExternalAccount("bo", [bob])).toBeNull();
    expect(pickCloseExternalAccount("bob", [bob])).toEqual({ username: "bob", name: "Bob" });
  });
});

describe("suggestExternalUser", () => {
  it("returns the close display name from app_users", async () => {
    const users = loadUsers();
    query.mockResolvedValue({
      rows: [{ username: "acme.jsmith", display_name: "John Smith" }],
    });
    await expect(users.suggestExternalUser("acme.jsm")).resolves.toEqual({
      status: "ok",
      match: { username: "acme.jsmith", name: "John Smith" },
    });
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("source = 'external'");
    expect(sql).not.toContain("password_hash,");
    expect(params).toEqual(["acme.jsm%"]);
  });

  it("returns no match for an early prefix even if a row exists", async () => {
    const users = loadUsers();
    query.mockResolvedValue({
      rows: [{ username: "acme.jsmith", display_name: "John Smith" }],
    });
    await expect(users.suggestExternalUser("ac")).resolves.toEqual({ status: "ok", match: null });
  });

  it("returns no match when the database is not configured", async () => {
    const users = loadUsers({ databaseUrl: null });
    await expect(users.suggestExternalUser("acme.jsm")).resolves.toEqual({
      status: "unavailable",
      match: null,
    });
  });
});
