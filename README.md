# NDS Mapping Tool v4.1

Full-stack rebuild of the single-file `mapping_tool_v3.0.html` macro:
a **React + TypeScript** frontend and a **Python FastAPI** backend, run with
**Docker Compose**, configured through a single **`.env`** file with a local
PostgreSQL activity database.

Upload a KMZ/KML/CSV/XLSX or search intersections, tag every pin as **TMC / ATR /
DWY / OTHER** with region-aware naming, then export a Google Earth KMZ — TMC pins
are yellow, ATR pins are red/green/purple, DWY (driveway) pins are teal, OTHER
pins use stock pushpin colors, all grouped into folders like the old macro. A
TMC pin carries a yellow 30 m × 30 m study-area square (the macro's box, drawn
smaller), and a DWY pin the same square in teal, made round it the moment it
becomes TMC or DWY as real content: the square is a polygon in the document linked to
its pin, so it moves with the pin, can be resized by its corners, goes when the
pin is retyped or deleted, and exports directly after the pin
(`backend/app/constants.py` sets the size, served through `/api/config`). The
export writes the squares it is handed and never makes one of its own — a pin
whose square was deleted exports as a point alone, and a file's own polygons
come back exactly as they arrived.

A KMZ/KML the app did not write is a **client's** file, and is treated as one:
its placemarks arrive **unassigned**, keeping the name, pushpin color, note and
folder they came in with, so uploading a file and exporting it unchanged gives
that document back. Assigning a study type restyles a pin and lets it take
that type's own settings (Duration, study options, color), but never renames or refiles it — the
client's name stays put (with the study settings appended to it), and so does
their folder. A one-click button on the pin card swaps that name for the app's
own `TMC-001`, and typing in **Export name** overrides both.

```
Browser ──► nginx (frontend container, :8080)
              ├── serves the built React app
              └── proxies /api/* ──► FastAPI (backend container, :8000)
                                        ├── parses KMZ/KML/CSV/XLSX
                                        ├── builds names + KMZ export
                                        ├── serves config (incl. Maps key from .env)
                                        └── records upload/download activity in PostgreSQL
Google Maps JS API (map, place search, geocoding) loads in the browser with the
key the backend hands out at runtime — changing the key never needs a rebuild.
```

For a shared company deployment, the app also supports BT Upload's production
identity path: Apache validates the user's Windows Kerberos ticket, forwards
`X-Remote-User`, and the backend resolves the account to its AD display name.
See [BT-compatible Windows identity](#bt-compatible-windows-identity).

## Quick start (Docker)

```bash
cp .env.example .env        # then fill in GOOGLE_MAPS_API_KEY (already done on this machine)
docker compose up -d --build
```

| URL | What |
|---|---|
| http://localhost:8080 | The app |
| http://localhost:8001/docs | Interactive API docs (FastAPI/Swagger) |

> Host port **8001** is used for direct API access because another project on
> this machine already occupies 8000. The frontend talks to the backend over
> the internal Docker network, so this port is optional convenience only

## Local development (without Docker)

Backend (Python 3.12+):

```bash
cd backend
python -m venv .venv && .venv\Scripts\activate      # Windows
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

Frontend (Node 20.19+/22+):

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173, proxies /api to :8000
```

## Tests

The backend has an 87-test pytest suite, including a **golden round-trip test**:
it parses `Sample v3/Sample Input` and asserts the generated `doc.kml` matches
`Sample v3/Sample Output No Changes` — i.e. the Python engine reproduces the
old macro byte-for-byte (floats compared at 8 decimal places because JS and
Python trig differ in the last machine digit).

```bash
cd backend
python -m pytest                    # local venv
# or without Python installed:
docker run --rm -v "%cd%:/w" -w /w python:3.12-slim \
  sh -c "pip install -q -r requirements-dev.txt && python -m pytest"
```

Frontend type-safety: `npm run typecheck` (strict TypeScript; `npm run build` runs it too).

## Configuration (`.env`)

| Variable | Purpose |
|---|---|
| `GOOGLE_MAPS_API_KEY` | Maps JavaScript API + Places API key, served to the browser via `/api/config`. |
| `CORS_ORIGINS` | Comma-separated origins allowed to call the API/auth-server cross-origin. Per environment, use only that host (e.g. DEV `http://192.168.0.21`). Docker via nginx is same-origin; localhost entries are for local Vite/docker. |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | Local PostgreSQL database name and credentials used by Docker Compose. Defaults to `mapping_tool` / `mapping_tool` / `mapping_tool`. |
| `POSTGRES_PORT` | Windows/DBeaver port for local PostgreSQL. Defaults to `5433` to avoid clashing with BT Upload's `5432`. |
| `DATABASE_URL` | PostgreSQL URL used by local scripts and future deployments. For Docker, the backend connects internally through `db:5432`; from Windows/DBeaver use `localhost:5433`. |
| `DB_SCHEMA` | PostgreSQL schema for migrations and the `file_activity` table. Defaults to `public`. |
| `STORE_FILE_BASE64` | `true` (default) stores each uploaded/downloaded file's content base64-encoded in `file_activity.file_base64`; `false` leaves the column `NULL` and records metadata only. |
| `USAGE_LOG_PATH` | JSONL file for anonymous usage pings (in Docker: `/data/usage_logs.jsonl` on the `usage-data` volume). |
| `AUTH_METHOD` | `ntlm` (default/current local behavior) or `proxy` (BT Upload's Apache Kerberos/GSSAPI production behavior). |
| `AD_DC` / `AD_BASE_DN` / `AD_BIND_USER` / `AD_BIND_PASSWORD` | Active Directory (LDAP) connection used to turn the detected Windows login into a full display name — same values bt-upload-app uses. Leave blank to skip the lookup (the chip then shows the raw account name). |
| `WINDOWS_USER` | Fallback identity (sAMAccountName) when the browser can't complete the NTLM handshake — mirrors bt-upload-app's local-dev fallback. |
| `NTLM_ENABLED` | `true` (default) lets `GET /api/me` drive the silent browser NTLM handshake. Set `false` to only use `WINDOWS_USER`. |
| `NTLM_SESSION_SECRET` | Optional explicit secret for signing the 24 h NTLM-mode session cookie; derived from `AD_BIND_PASSWORD` when empty. |

## Users: `app_users`

Backend migration `003`. **External accounts only** — the people Active
Directory does not know. Staff are never written here: AD is the authority on
their identity, and `file_activity.created_by` is what records who uses the app.

| Column | |
|---|---|
| `username` | primary key, stored lower-cased — sign-in is case-insensitive |
| `password_hash` | bcrypt. This *is* the credential the auth-server checks. |
| `display_name` | shown in the UI and written to `file_activity.created_by` |
| `source` | always `external` on new rows (see legacy note below) |
| `last_login_at` | last time we saw this account using the app |

Rows are created by hand (below). `last_login_at` is then kept current from two
places, so it reflects *use* and not merely sign-ins:

- the **auth-server**, when the account signs in
- the **backend**, on every authenticated `/api` request from that account, at
  most once per five minutes. This is the case that matters in practice: a
  browser holding a valid JWT never signs in again, so without it a daily user
  could look idle for as long as their token lives.

Without `DATABASE_URL` both are silently skipped and the app still runs (staff
can still sign in — that path never touches the database).

> **Legacy `internal` rows.** Staff sign-ins used to be stamped here. Nothing
> writes them any more, and they are ignored by the credential lookup, but rows
> created before that change are still present and will show a stale
> `last_login_at`. Clear them whenever convenient:
> `DELETE FROM app_users WHERE source = 'internal';`

### Accounts for people outside the NDS network

Active Directory only knows NDS staff, so partners and contractors sign in with
an account we issue them by hand. The auth-server checks these **before** it
tries AD, which also keeps them working when the LDAP link is down.

Everything downstream is identical to a Windows sign-in: the same JWT, the same
`created_by` on `file_activity`. The only difference is a `source: "external"`
claim in the token, which tells the backend not to look the person up in AD.

Add rows yourself, in SQL. With `pgcrypto` available (migration 003 enables it
when it can), the password is hashed inside the `INSERT` — never store plaintext:

```sql
INSERT INTO app_users (username, password_hash, display_name, source)
VALUES ('acme.jsmith', crypt('the-password-you-give-them', gen_salt('bf')), 'John Smith', 'external');
```

Change a password, or take the account away:

```sql
UPDATE app_users SET password_hash = crypt('new-password', gen_salt('bf')) WHERE username = 'acme.jsmith';
DELETE FROM app_users WHERE username = 'acme.jsmith';
```

Deleting the account does not touch their history: `file_activity` stores the
display name it was given at the time.

If `pgcrypto` is not installed on the server, generate the bcrypt hash elsewhere
(for example
`docker compose exec auth-server node -e "console.log(require('bcryptjs').hashSync(process.argv[1],10))" 'the-password'`)
and paste the resulting `$2a$…` string into `password_hash`.

`python scripts/migrate.py` prints how many external accounts exist, which is the
quickest way to confirm the rows landed in the schema the app reads.

### Which external accounts are in use

```sql
SELECT username, display_name, last_login_at
  FROM app_users WHERE source = 'external'
 ORDER BY last_login_at DESC NULLS LAST;
```

For staff — or for everyone at once — query `file_activity` instead, which
records `created_by` on every upload and download.

## Automatic sign-in for staff, a form for everyone else

At startup the frontend asks `GET /auth/api/auth/mode`. The auth-server compares
the client address (`X-Real-IP`, forwarded by nginx) against private CIDRs
hardcoded in `auth-server` (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`):

- **inside the network** → run the NTLM handshake. The browser answers with the
  Windows session already on the PC, the auth-server validates it against AD, and
  the person is signed in without typing anything. Nothing is written to
  `app_users` — the whole path is AD-only.
- **outside**, unreachable, or served from `localhost`/a bare IP → skip NTLM
  entirely and show the app's own "Sign in to continue" screen, where an external
  account signs in with the username and password we issued.

The form also accepts an NDS employee ID (validated by an LDAP bind), as a
fallback for staff whose browser cannot do the handshake.

### When the browser shows its own password box

Never, by design. That box is not part of this app: it is what the browser draws
for a `401` carrying `WWW-Authenticate: NTLM`, and it appears whenever the site is
**not** in the Windows Intranet zone — `localhost` and bare IPs never are. Since
the handshake could only produce the box there, and never the silent sign-on it
exists for, the frontend does not start it at all on those hosts and goes
straight to its own sign-in screen.

On a trusted intranet hostname the same handshake is completely silent, which is
where automatic staff sign-in actually happens. If a box ever does appear, the
fix is the *hostname*, not the app:

- serve it from an intranet DNS name (`http://mapping.ad.one-nds.net`), **or**
- add the host to the browser's allowlist policy — Chrome/Edge
  `AuthServerAllowlist` — which is the only way to get silent SSO on `localhost`
  during development

## BT-compatible Windows identity

The two supported modes use the same account normalization and LDAP profile
lookup as BT Upload. A login such as `DOMAIN\\jdoe` or
`jdoe@ad.one-nds.net` is normalized to `jdoe`, then searched with
`(sAMAccountName=jdoe)` across the complete `AD_BASE_DN` subtree. Country or
office OU therefore does not affect detection as long as the account belongs
under that directory base and the server can reach the domain controller.

### Local/internal mode: `AUTH_METHOD=ntlm`

This preserves the existing Mapping Tool behavior. Only `GET /api/me` starts
the browser NTLM handshake; a signed 24-hour cookie then carries the identity
on later requests. If detection fails, the app stays available anonymously.
This mode identifies the username but does not cryptographically validate the
NTLM response, so it must not be the security boundary for database auditing.

### Shared production mode: `AUTH_METHOD=proxy`

This is the BT Upload production model. Put the application behind the company
Apache GSSAPI/Kerberos proxy, have Apache replace and set `X-Remote-User` from
its authenticated `REMOTE_USER`, and set:

```env
AUTH_METHOD=proxy
WINDOWS_USER=
AD_DC=samba-ad.ad.one-nds.net
AD_BASE_DN=DC=ad,DC=one-nds,DC=net
AD_BIND_USER=your-ldap-service-account
AD_BIND_PASSWORD=your-secret
```

In proxy mode, every non-health API request requires the forwarded identity and
returns `401` when it is absent. The backend exposes `X-Request-ID` and
`X-Created-By` response headers, and `GET /api/me` returns the stable Windows
account, AD display name, email, distinguished name and group memberships.

`X-Created-By` carries a display name straight out of Active Directory, so it is
percent-encoded UTF-8 (`Łukasz Nowak` → `%C5%81ukasz Nowak`; spaces stay
literal). Decode it with `decodeURIComponent`. Header values are latin-1 on the
wire, so sending such a name raw raises *after* the route has run — a 500 on a
request that already did its work. `/api/me` returns the same name as plain JSON
and needs no decoding.
That stable `samAccountName` plus display name can be written directly into the
future download-audit table.

Security requirement: the backend port must not be publicly reachable in
proxy mode, and the trusted proxy must overwrite (not pass through) any client
supplied `X-Remote-User` header.

## API

| Endpoint | Description |
|---|---|
| `GET /api/health` | Liveness + version. |
| `GET /api/config` | Maps key **and all domain constants** (regions, ATR subtypes, pin colors, filename templates). The frontend renders from this, so those lists live in exactly one place: `backend/app/constants.py`. |
| `POST /api/parse` | KMZ/KML upload → pins and an `upload` activity row. |
| `POST /api/parse-csv` | CSV/XLSX location list → rows to drop pins on, and an `upload` activity row. A file in the standard import template also returns its header block as `metadata`, with the region its Region names by the client's field mapping. |
| `POST /api/parse-route-file` | CSV/XLSX route list (Main Road, Beginning, Ending, Custom\_ID, City, State) → one beginning/ending pair per row, and an `upload` activity row. Reads the standard import template too, returning its header block as `metadata`. |
| `POST /api/generate` | Pins + region + filename → KMZ download and a `download` activity row. |
| `POST /api/usage` | Anonymous usage ping (replaces the macro's never-configured Firebase logging). Stamped with the detected user when known. |
| `GET /api/me` | Current Windows/AD profile. In `ntlm` mode this drives the quiet-first browser handshake; in `proxy` mode it reads the Kerberos-authenticated identity supplied by Apache. Returns account, display name, email, DN, groups and identity source. |

## Feature parity with the v3 macro

Everything the macro did, same rules, same output:

- KMZ/KML upload (Point placemarks → pins; a file's own polygons, paths and cameras are kept and re-exported as they arrived — no study-area square is added to an uploaded pin; names kept as reference)
- CSV bulk import (Street, City, State) with header detection, quoted commas, 200 ms geocode pacing, failure list
- Google Maps view: search + autocomplete (a picked result is now a temporary marker, not a pin — see DEV-379 below), add pin, draggable markers, click marker → jump to its card, auto-fit bounds, zoom cap for single pins
- Pin types: **TMC** (yellow pin + 30 m × 30 m study-area square, duration, persons — now the Person field every type has, see DEV-365 below), **ATR** (red, green or purple pin — see below — region subtypes, custom duration), **DWY** (teal pin, a name and nothing else — see below), **OTHER** (8 stock pushpin colors)
- Custom label per pin (replaces the TMC/ATR/DWY/OTHER prefix; `-001` numbering per type always appended)
- Regions: NoCal, SoCal, FL & SE, NE & Mid Atlantic, South Central — controlling ATR subtype presets, duration-field visibility and the filename template (auto-swapped only if you haven't edited it)
- Bulk "set all pins to one study" with color/label for OTHER
- Clear pins, live name previews, generate & download `<name>.kmz`
- First-visit name prompt + per-session usage log (Firebase → simple backend JSONL)

### Deliberate improvements

- **ATR duration normalization (bug fix):** v3 built `"48-HR-HR …"` if you typed
  `48-HR` (its own placeholder!) with a subtype selected, but `"48 VOLUME"` if you
  typed `48` without one. Now `48`, `48-`, `48HR` and `48-HR` all yield `48-HR`.
- **Prepped location lists (Location, Coordinates, Custom\_ID):** a CSV or XLSX
  somebody has already put coordinates against is placed at its word — no
  geocoding, no quota, and no Google Maps needed to import it at all. The
  `Location` cell is what the pin came in as, and `Custom_ID` is bracketed onto
  the name the app builds: **`TMC-001 (ABC-12345)`**. The id tags the pin, it
  does not number it — the pin takes its place in the run like every other, so
  dragging its card up the list rewrites the `-001` and carries the id along
  untouched. The column is optional; rows without one are plain `TMC-002`. Pin
  uploads take this layout alongside (Street, City, State).
- **Route lists are one file (Main Road, Beginning, Ending, Custom\_ID, City,
  State):** a row is a whole route — the road the count runs along, the two
  cross streets it runs between, and the client id, city and state both of
  those ends share. Each end is built as the junction it is (`Creek Rd & NY
  9G`) and geocoded like any other address, then the two are driven along the
  streets and get an ATR pin at the middle of the drive. This replaced two
  uploads — a beginning list and an ending list, paired by row number — which
  left it to whoever built them to keep the two in step, and could hand one
  route two different Custom IDs. A single row cannot disagree with itself.
  Rows missing either cross street are skipped, as are the trailing blank rows
  a spreadsheet export leaves behind. The columns may sit in any order, but the
  file must name them: nothing here is read positionally.
- **Route lines and pins on the road (DEV-382):** a route's line keeps OSRM's
  road to within 1 m (`routeLine.thinRouteLine`). It used to be thinned to
  12 m and capped at 120 evenly spaced points, which ran it down the verge of
  gentle curves once zoomed in, and over 1 km off on a long drive. The ATR
  pin is placed along that line, so it stands on the road too. Every pushpin
  is anchored at its needle (x 20, y 62 of the 64px artwork, Google Earth's
  own hotSpot), not at the image's bottom centre, which had drawn the needle
  12 px west of its point at every zoom. A route OSRM could not drive is
  saved with `straight: true`, drawn dashed and labelled on its card as a
  straight line, until dragging an end gets a road route. The route's end
  dots stay on the junctions that were geocoded. OSRM draws OpenStreetMap's
  roads, so where those disagree with Google's imagery a line can still sit
  a few metres off.
- **ATR pin colors in every region (DEV-357):** v3 had a red/green "speed
  requested" toggle in South Central only. Every ATR pin now has a Pin color
  of its own — red, green or purple — in every region. Ticking a study option
  picks it (Speed → green, Volume → red, Class → purple; Speed wins over the
  other two and Volume over Class, and nothing ticked is red), and the Pin
  color swatches choose another by hand without touching the name or the
  study options. The export writes the same pushpin; pins saved before this
  keep the red or green they had.
- **DWY study type (DEV-358):** a driveway count, offered directly below ATR
  in every study-type dropdown (TMC, ATR, DWY, OTHER). A DWY pin has only a
  Name — `DWY-001`, `DWY-002` in a run of its own, renamed like any pin — and
  is teal: Google Earth has no teal pushpin, so it is the stock white one with
  teal multiplied in, which is what the export writes and what the map bakes.
  Like a TMC pin it carries a 30 m × 30 m square, linked to it the same way —
  made the moment a pin becomes DWY, following the pin when it is dragged,
  gone when the pin is retyped or deleted — but teal, border and translucent
  fill at the usual width and opacity. An area drawn under a DWY pin (the pin
  the app files it under, by the usual rules) is teal too. Each area keeps its
  color as its own, through export and re-upload, and no other pin or area
  changes color. DWY pins sit in a renameable **DWY** folder after ATR and
  before OTHER, in Places and in the file alike.
- **The standard import template (DEV-359):** a location list may open with
  a header block — a label and its value per row: Region, Study Type, Date,
  Client Name, Firm Name, Email Subject, City-State — above its table of
  locations (Street, Coordinates, Beginning, End, City, State, Custom ID),
  with any number of blank rows between. The header rows, the column headings
  and the blank rows never become pins; the table is found by its headings
  and imported like any other list, a row with no coordinates geocoded from
  its street, city and state. A cell that says `null` (or `undefined`, `N/A`)
  is read as empty, in this and every other list. On import, Configure &
  Export is filled in from the header. **Region** follows the client's field
  mapping: Florida and Southeast are FL & SE, Northeast and Mid-Atlantic are
  NE & Mid Atlantic, South Central, NoCal and SoCal are themselves — and
  anything else (Midwest, NYC, NYS, Nationwide, a blank) puts the picker on
  "— choose —", whatever an earlier file had set, with the import saying why.
  **Output filename** is typed from Firm Name, Client Name, City-State and
  Date: `MAP_Firm_Client_Newnan-GA_09.21.2026_v#`. With no Date the name is
  dated today (mm.dd.yyyy, by the analyst's own calendar); any other value the
  header leaves out keeps its placeholder, never a "null"; the version stays
  `v#` for the analyst to set. Both stay ordinary fields to check and change
  before exporting, and undoing the import puts the region back. Study Type
  and Email Subject are read but change nothing: imported locations are TMC
  pins, as they always have been. The **route upload** takes the same file
  and fills Configure & Export in the same way: past the header block, the
  table's rows with a Beginning and an End are the routes (the rows with
  neither are not), and an end that already names its junction — "US Alt 27
  & April Ct" — is geocoded as it stands rather than put on the Street again,
  in any route list.
- **Location details on every pin (DEV-365):** every study type's card —
  TMC, ATR, DWY, OTHER and unassigned — has **Camera** and **Person** counts
  and a multi-line **Location Notes** box, under whatever settings the type
  has of its own. A count is a whole number, 0 or more, or left empty until
  somebody gives one; a minus sign, a decimal point or a letter is simply not
  taken. The notes are kept exactly as typed, line breaks and all, and the box
  grows with them. Person is TMC's old Persons field widened to every type,
  not a second one: a TMC pin keeps the count it had, and more than one
  person still reaches its name as `(2 PERSON)`; nothing else here touches a
  name. Each pin's are its own, a change of study type keeps them, and they go
  wherever the pin goes — Temporary Places, My Places, undo, and the export
  request, whose file carries them in its metadata so a re-upload brings them
  back (never in the client-visible description). A new pin starts with no
  counts; a pin saved before this keeps its TMC person count, while the `1`
  every other type carried by default — it never had the field — comes back
  empty. For the CSV export they are **No. of Cam**, **No. of Person** and
  **Location Notes** (`LOCATION_DETAIL_COLUMNS` / `Pin.location_details()`).
- **CSV export (DEV-366).** Configure & Export offers **CSV** beside KMZ and
  KML: one row per pin of every study type — nothing else gets a row — under
  Order, Name, Custom ID, Coordinates, City, County, State, Main Street, Main
  St Direction Tag, Secondary Street, Secondary St Direction Tag, Tertiary
  Street, Tertiary St Direction Tag, Location Notes, No. of Cam, No. of Person
  (`constants.CSV_COLUMNS`, headed as the client's sample sheet heads them).
  The direction tags (DEV-385, `csv_export.street_tags`) are what the pin's
  card says about each street: a TMC's `NS` and `EW`; an ATR's chosen
  direction, then its position against the secondary street (`Just North of`
  or `Just South of` an NS street, `Just East of` or `Just West of` an EW
  one), or `between` plus the tertiary street's direction once "+ Tertiary
  St" is pressed; nothing for DWY, OTHER or unassigned pins. Rows are numbered from
  1 in the order Places lists the pins (read off the KML the same export
  would write: `kmz_builder.pin_document_order`). Coordinates are `lat, lon` as stored; a
  cell with nothing in it says `null`; the file is UTF-8 with a BOM so Excel
  keeps accents, and the csv module quotes commas, quotes and line breaks.
  Where a pin is in words comes from its import first (`Pin.place` — a list's
  City/State, a County column, Main/Secondary/Tertiary Street columns or the
  streets its Street cell names, split on `&`/`@`); whatever that leaves out
  is looked up in the browser at export time (`frontend/src/placeDetails.ts`):
  Google's reverse geocoder for city/county/state and OSRM's `nearest` service
  for the named roads meeting at the pin (main within 100 m, cross streets
  within 35 m, written USPS-style: "W 45th St"). The lookup is kept on the pin
  as `Pin.placeLookup` with the coordinate it was made for, so later exports
  ask nothing again — until the pin is dragged, when it is ignored and asked
  again. A plain CSV has no formatting, so there are no borders or bold
  headings in it.
- **Per-pin delete** (v3 could only clear everything).
- **Bulk actions over Location details (DEV-376):** "Set selected pins to one
  study" sits directly above the Location details list — it used to be in
  Configure & Export — with **Delete selected pins** beside it and the number
  of ticked pins next to both. Only ticked pins take part: a pin picked on the
  map or open for editing is left alone unless its own box is ticked, and with
  nothing ticked both are greyed out. A bulk delete asks first, as every delete
  of several pins does, then takes each pin exactly as its own delete would —
  its study area goes with it, a route it stood on keeps its dots and line and
  re-spaces its other pins, and the numbering closes up behind it. One undo
  brings them all back.
- **Search results are temporary markers (DEV-379):** picking a search result
  flies the map there and marks it with a dark magnifier marker and a
  dashed-edged name chip — it no longer adds a pin and study area. The marker
  is a reference only: never a pin, a row, an undo step, or part of the save,
  the counts, the bulk actions or any export. Picking another result replaces
  it; it goes once something is put on the map (a pin, area, path, camera,
  icon, route pin or list import) or the search box's × is pressed — arming a
  tool or cancelling a placement leaves it up.
- **Confirmation before a KMZ/KML upload replaces existing pins** (v3 silently wiped them).
- Styled confirm dialogs and toasts instead of `window.confirm`; step-guided
  sidebar with a locked Settings section until pins exist; live TMC/ATR/DWY/OTHER
  count chips; map empty-state; export-name preview strip; graceful "map
  unavailable" mode (upload → tag → export still works without a Maps key).

## Project layout

```
.
├── docker-compose.yml      # frontend :8080, backend :8001→8000, persistent data volume
├── .env / .env.example
├── backend/
│   ├── app/
│   │   ├── main.py         # FastAPI app + CORS
│   │   ├── routes.py       # /api endpoints
│   │   ├── config.py       # .env settings, including PostgreSQL config
│   │   ├── database.py     # PostgreSQL engine, migrations, activity inserts
│   │   ├── migrations/     # ordered, idempotent SQL migrations
│   │   ├── constants.py    # regions, subtypes, colors, templates (single source of truth)
│   │   ├── models.py       # Pydantic models (camelCase JSON)
│   │   ├── naming.py       # pin-name builder (port of v3 buildName)
│   │   ├── geometry.py     # arrangement measurements (nearest camera, point in ring), JS-identical float formatting
│   │   ├── kml_io.py       # KMZ/KML parsing + CSV/XLSX location lists
│   │   └── kmz_builder.py  # KML/KMZ generation (byte-compatible with v3)
│   └── tests/              # 87 tests incl. database and golden round-trip coverage
└── frontend/
    ├── src/
    │   ├── App.tsx         # state + orchestration
    │   ├── naming.ts       # live-preview mirror of backend naming (keep in sync!)
    │   ├── api.ts / maps.ts / types.ts
    │   └── components/     # MapCanvas, PinPanel, PinCard, DirectionsPanel, Search/Upload/Settings panels, dialogs, toasts
    └── nginx.conf          # serves SPA + proxies /api → backend
```

## File activity database

The backend automatically applies pending migrations at startup. To migrate
manually, run `python scripts/migrate.py` from `backend`. The
`file_activity` table stores `filename`, `file_type`, `file_base64`, `action`,
`created_by`, and `created_at`; `action` is constrained to `upload` or
`download`. `file_base64` holds the exact file content — the uploaded KMZ/KML/
CSV bytes or the generated KMZ download — encoded as base64. It is `NULL` for
rows recorded before the column existed and for rows recorded while the
`STORE_FILE_BASE64` flag is off.

Only successfully parsed uploads and successfully generated downloads are
recorded. `created_by` prefers the AD display name, then the Windows account,
and finally `Anonymous` when local identity detection is unavailable.

For DBeaver, create a PostgreSQL connection with:

| Field | Value |
|---|---|
| Host | `localhost` |
| Port | `5433` |
| Database | `mapping_tool` |
| Username | `mapping_tool` |
| Password | `mapping_tool` |

Equivalent JDBC URL: `jdbc:postgresql://localhost:5433/mapping_tool`.

## Troubleshooting

- **Port already allocated** — other projects on this machine use 8000/5173;
  adjust the host side of `ports:` in `docker-compose.yml`.
- **"Map unavailable" overlay** — key missing/invalid or referrer-restricted.
  Fix `GOOGLE_MAPS_API_KEY` in `.env`, `docker compose restart backend`, reload.
  Upload → tag → export keeps working meanwhile.
- **Console warning about `places.Autocomplete`** — Google's deprecation notice
  for the legacy autocomplete (same one v3 used). Existing keys keep working;
  migration target is `PlaceAutocompleteElement` if Google ever sets a date.
