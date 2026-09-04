-- My Places: each person's own work, kept between sessions.
--
-- Google Earth writes this to myplaces.kml on the machine you sat at. A browser
-- has nowhere equivalent to write, and an analyst who moves between a laptop and
-- a desk would find "their" places on only one of them, so it lives here instead
-- and follows the login rather than the computer.
--
-- One row per person, holding the whole document as JSON rather than a table per
-- kind. The document is read and written whole — restored in one go at sign-in,
-- saved in one go after an edit — and there is exactly one writer per row, so
-- there is nothing a normalised schema would buy except joins. Its shape is the
-- frontend's MapDoc, and keeping it opaque here is deliberate: pins have gained
-- fields three times already, and none of those releases should have needed a
-- migration.
--
-- Temporary Places is deliberately absent. It is the bucket for files opened to
-- work against for an hour, it is cached in the browser that opened them, and
-- putting it here would make "temporary" the one thing it is not.
CREATE TABLE IF NOT EXISTS my_places (
    -- The Windows login, lower-cased, exactly as app_users stores it. Not a
    -- generated id: the login is what the JWT carries on every request, so it is
    -- the one key that needs no lookup to arrive at.
    username TEXT PRIMARY KEY CHECK (username = lower(username)),
    document JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_my_places_updated_at
    ON my_places (updated_at DESC);
