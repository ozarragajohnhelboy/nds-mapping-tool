"use strict";

/**
 * The `app_users` table (backend migration 003) — who may sign in, and who has.
 *
 * Two jobs, one table:
 *
 *   verifyExternalUser() — the credential check for people outside the NDS
 *     network. Active Directory only knows NDS staff, so a partner or
 *     contractor has no Windows login to validate; we hand them a username and
 *     password that live here instead.
 *
 *   recordSignIn() — every successful sign-in, staff included, upserts a row.
 *     That is what makes this table answer "who actually uses the app": staff
 *     rows appear on their own, carrying the AD display name and the time.
 *     Staff rows never get a password_hash; their password stays in AD.
 *
 * The pool is created lazily so the auth-server still starts, and still serves
 * AD logins, when DATABASE_URL is unset or the database is down.
 */

const bcrypt = require("bcryptjs");
const { Pool } = require("pg");

const DATABASE_URL = process.env.DATABASE_URL || "";
const DB_SCHEMA = process.env.DB_SCHEMA || "public";

let pool = null;

/** True when the app_users table is configured at all. */
function isEnabled() {
  return DATABASE_URL.trim() !== "";
}

function getPool() {
  if (!isEnabled()) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: DATABASE_URL,
      max: 4,
      connectionTimeoutMillis: 10000,
      idle_in_transaction_session_timeout: 10000,
      // Same schema the backend migrations run in.
      options: `-c search_path=${DB_SCHEMA}`,
    });
    // An idle client dropped by the server must not take the process with it.
    pool.on("error", (err) => console.error("[users] pool error:", err.message));
  }
  return pool;
}

/**
 * Verify a username/password against the external accounts in the table.
 *
 * Returns:
 *   { status: "ok", user }        — credentials valid
 *   { status: "invalid" }         — no such external account, or wrong password
 *   { status: "unavailable" }     — table/database not reachable; caller should
 *                                   fall through to AD rather than reject
 */
async function verifyExternalUser(username, password) {
  const db = getPool();
  if (!db) return { status: "unavailable", detail: "DATABASE_URL not set" };

  const login = String(username || "").trim().toLowerCase();
  if (!login || !password) return { status: "invalid" };

  let row;
  try {
    const result = await db.query(
      `SELECT username, password_hash, display_name
         FROM app_users
        WHERE username = $1 AND source = 'external' AND password_hash IS NOT NULL
        LIMIT 1`,
      [login]
    );
    row = result.rows[0];
  } catch (err) {
    console.error("[users] lookup failed:", err.message);
    return { status: "unavailable", detail: err.message };
  }

  // Hash a throwaway value when the user does not exist so a missing account and
  // a wrong password take the same time to answer.
  const hash = row ? row.password_hash : "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi";
  let matches = false;
  try {
    matches = await bcrypt.compare(password, hash);
  } catch {
    matches = false; // malformed hash in the table — treat as a failed sign-in
  }
  if (!row || !matches) return { status: "invalid" };

  return {
    status: "ok",
    user: {
      username: row.username,
      name: row.display_name || row.username,
      // These accounts carry no mailbox; the claim stays for JWT shape parity.
      email: "",
      source: "external",
    },
  };
}

/**
 * Stamp a successful sign-in. Staff rows are created here on first use and
 * learn the newest AD display name on every later one.
 *
 * A hand-made external account is left completely alone by a staff sign-in of
 * the same name: it keeps its password, its source and its display name. Two
 * people cannot collide into one identity by accident.
 *
 * Best-effort by design: signing in must not fail because the log did.
 */
async function recordSignIn(user) {
  const db = getPool();
  if (!db) return;

  const login = String(user?.username || "").trim().toLowerCase();
  if (!login) return;
  const displayName = String(user?.name || "").trim() || login;

  try {
    if (user?.source === "external") {
      // The row is where the credentials just came from — only the time is new.
      // (Inserting one here would fail the "external rows need a password" check
      // anyway, since we never handle the plaintext to hash.)
      await db.query("UPDATE app_users SET last_login_at = now() WHERE username = $1", [login]);
      return;
    }
    await db.query(
      `INSERT INTO app_users (username, display_name, source, last_login_at)
            VALUES ($1, $2, 'internal', now())
       ON CONFLICT (username) DO UPDATE
               SET display_name  = EXCLUDED.display_name,
                   last_login_at = EXCLUDED.last_login_at
             WHERE app_users.source = 'internal'`,
      [login, displayName]
    );
  } catch (err) {
    console.warn("[users] sign-in not recorded for", login, "—", err.message);
  }
}

module.exports = { isEnabled, verifyExternalUser, recordSignIn, getPool };
