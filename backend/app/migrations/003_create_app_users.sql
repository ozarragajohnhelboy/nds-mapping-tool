-- Everyone who uses the app, in one table.
--
-- Two kinds of row, told apart by `source`:
--   'internal' — NDS staff, authenticated by Active Directory. The row is
--                written automatically on each sign-in, so this table answers
--                "who is actually using the tool". No password is ever stored.
--   'external' — partners/contractors, who have no AD account. Rows are added
--                by hand (see README) and the password hash here IS the
--                credential the auth-server checks.
--
-- pgcrypto is what makes a hand-written INSERT practical: it lets the password
-- be hashed inside the INSERT with crypt(...,gen_salt('bf')). It needs
-- superuser on some managed servers, so a failure here is not fatal — hashes
-- can also be generated outside the database.
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
EXCEPTION
    WHEN insufficient_privilege OR undefined_file THEN
        RAISE NOTICE 'pgcrypto unavailable — generate bcrypt hashes outside the database.';
END;
$$;

CREATE TABLE IF NOT EXISTS app_users (
    -- The login itself is the key. Stored lower-cased so sign-in is
    -- case-insensitive, the way an AD login is.
    username TEXT PRIMARY KEY CHECK (username = lower(username)),
    -- bcrypt ($2a$/$2b$), and only for external accounts. NULL for staff:
    -- their password lives in Active Directory and must never be copied here.
    password_hash TEXT,
    -- Shown in the UI and written to file_activity.created_by. For staff this
    -- is the AD displayName, refreshed on every sign-in.
    display_name TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'external' CHECK (source IN ('internal', 'external')),
    -- Stamped on every successful sign-in; NULL only until first use.
    last_login_at TIMESTAMPTZ,
    -- An external account with no hash could never sign in — reject it at write
    -- time rather than leaving a dead row someone has to debug.
    CONSTRAINT app_users_external_needs_password
        CHECK (source <> 'external' OR password_hash IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS ix_app_users_last_login
    ON app_users (last_login_at DESC NULLS LAST);
