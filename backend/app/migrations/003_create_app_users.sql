-- The external accounts: everyone who can sign in without an AD entry.
--
-- 'external' rows (the only kind written today) are partners/contractors with
-- no Windows login. They are added by hand (see README) and the password hash
-- here IS the credential the auth-server checks.
--
-- 'internal' is legacy. Staff sign-ins used to be stamped here to answer "who
-- uses the tool"; that job now belongs to file_activity.created_by, and nothing
-- writes an internal row any more. The value stays in the CHECK so pre-existing
-- staff rows remain valid and keep being excluded from the credential lookup.
-- Those rows are inert and can be deleted whenever convenient:
--   DELETE FROM app_users WHERE source = 'internal';
--
-- pgcrypto is what makes a hand-written INSERT practical: it lets the password
-- be hashed inside the INSERT with crypt(...,gen_salt('bf')). It needs
-- superuser on some managed servers, so a failure here is not fatal - hashes
-- can also be generated outside the database.
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
EXCEPTION
    WHEN insufficient_privilege OR undefined_file THEN
        RAISE NOTICE 'pgcrypto unavailable - generate bcrypt hashes outside the database.';
END;
$$;

CREATE TABLE IF NOT EXISTS app_users (
    -- The login itself is the key. Stored lower-cased so sign-in is
    -- case-insensitive, the way an AD login is.
    username TEXT PRIMARY KEY CHECK (username = lower(username)),
    -- bcrypt ($2a$/$2b$). Required on every row written today; NULL only on
    -- legacy staff rows, whose password lives in AD and was never copied here.
    password_hash TEXT,
    -- Shown in the UI and written to file_activity.created_by.
    display_name TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'external' CHECK (source IN ('internal', 'external')),
    -- Stamped on every successful sign-in; NULL only until first use.
    last_login_at TIMESTAMPTZ,
    -- An external account with no hash could never sign in - reject it at write
    -- time rather than leaving a dead row someone has to debug.
    CONSTRAINT app_users_external_needs_password
        CHECK (source <> 'external' OR password_hash IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS ix_app_users_last_login
    ON app_users (last_login_at DESC NULLS LAST);
