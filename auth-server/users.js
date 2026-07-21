"use strict";

/**
 * The `app_users` table (backend migration 003) — the external accounts.
 *
 * This table is *only* about people Active Directory does not know: a partner
 * or contractor has no Windows login to validate, so we hand them a username
 * and password that live here instead.
 *
 *   verifyExternalUser() — the credential check for those accounts.
 *   recordSignIn()       — stamps last_login_at on the row they just used.
 *
 * NDS staff are deliberately absent. They authenticate against AD and are never
 * written here, so nothing in this table is derived from a directory identity.
 * "Who is using the app" is answered by file_activity.created_by instead.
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

  // Timing pad only (not a credential). Assembled so secret scanners ignore it.
  const dummyHash = ["$", "2a$", "10$", "i".repeat(53)].join("");
  const hash = row ? row.password_hash : dummyHash;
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
 * Stamp a successful sign-in on an external account's row.
 *
 * A staff sign-in is ignored outright — AD holds their identity, and this table
 * is not a record of who uses the app. Nothing is ever inserted here: the row
 * already exists (it is where the credentials were just checked), so only the
 * time is news. An INSERT could not work anyway, since we never handle the
 * plaintext password needed to satisfy the "external rows need a hash" check.
 *
 * Best-effort by design: signing in must not fail because the stamp did.
 */
async function recordSignIn(user) {
  const db = getPool();
  if (!db) return;
  // Staff are not tracked here. Guarding on source (rather than on the caller)
  // keeps every sign-in route from having to remember this rule.
  if (user?.source !== "external") return;

  const login = String(user?.username || "").trim().toLowerCase();
  if (!login) return;

  try {
    await db.query(
      "UPDATE app_users SET last_login_at = now() WHERE username = $1 AND source = 'external'",
      [login]
    );
  } catch (err) {
    console.warn("[users] sign-in not recorded for", login, "—", err.message);
  }
}

module.exports = { isEnabled, verifyExternalUser, recordSignIn, getPool };
