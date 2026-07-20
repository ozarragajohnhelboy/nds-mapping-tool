# NDS Mapping Tool v4.0

Full-stack rebuild of the single-file `mapping_tool_v3.0.html` macro:
a **React + TypeScript** frontend and a **Python FastAPI** backend, run with
**Docker Compose**, configured through a single **`.env`** file with a local
PostgreSQL activity database.

Upload a KMZ/KML/CSV or search intersections, tag every pin as **TMC / ATR /
OTHER** with region-aware naming, then export a Google Earth KMZ — TMC pins get
their 50 m "Untitled Polygon" square, ATR pins are red/green, OTHER pins use
stock pushpin colors, all grouped into folders exactly like the old macro.

```
Browser ──► nginx (frontend container, :8080)
              ├── serves the built React app
              ├── proxies /auth/* ─► auth-server (Node, :3001)
              │                        └── NTLM/password ─► Active Directory ─► JWT
              └── proxies /api/*  ─► FastAPI (backend container, :8000)
                                        ├── verifies the JWT on every request
                                        ├── parses KMZ/KML/CSV
                                        ├── builds names + KMZ export
                                        ├── serves config (incl. Maps key from .env)
                                        └── records upload/download activity in PostgreSQL
Google Maps JS API (map, place search, geocoding) loads in the browser with the
key the backend hands out at runtime — changing the key never needs a rebuild.
```

**Sign-in is required.** Nothing renders until Active Directory has vouched for
the visitor — the same `auth-server` gateway bt-upload-app uses. Domain-joined
PCs sign in silently; everyone else gets the Windows prompt, and cancelling it
lands on the app's own sign-in screen rather than inside the app. See
[Sign-in and Windows identity](#sign-in-and-windows-identity).

## Quick start (Docker)

```bash
cd app
cp .env.example .env        # then fill in GOOGLE_MAPS_API_KEY (already done on this machine)
docker compose up -d --build
```

| URL | What |
|---|---|
| http://localhost:8080 | The app |
| http://localhost:8001/docs | Interactive API docs (FastAPI/Swagger) |

> Host port **8001** is used for direct API access because another project on
> this machine already occupies 8000. The frontend talks to the backend over
> the internal Docker network, so this port is optional convenience only.

## Local development (without Docker)

Backend (Python 3.12+):

```bash
cd app/backend
python -m venv .venv && .venv\Scripts\activate      # Windows
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

Frontend (Node 20.19+/22+):

```bash
cd app/frontend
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
cd app/backend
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
| `CORS_ORIGINS` | Comma-separated origins allowed to call the API directly (only needed for the Vite dev server or other origins — nginx proxying is same-origin). |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | Local PostgreSQL database name and credentials used by Docker Compose. Defaults to `mapping_tool` / `mapping_tool` / `mapping_tool`. |
| `POSTGRES_PORT` | Windows/DBeaver port for local PostgreSQL. Defaults to `5433` to avoid clashing with BT Upload's `5432`. |
| `DATABASE_URL` | PostgreSQL URL used by local scripts and future deployments. For Docker, the backend connects internally through `db:5432`; from Windows/DBeaver use `localhost:5433`. |
| `DB_SCHEMA` | PostgreSQL schema for migrations and the `file_activity` table. Defaults to `public`. |
| `STORE_FILE_BASE64` | `true` (default) stores each uploaded/downloaded file's content base64-encoded in `file_activity.file_base64`; `false` leaves the column `NULL` and records metadata only. |
| `USAGE_LOG_PATH` | JSONL file for anonymous usage pings (in Docker: `/data/usage_logs.jsonl` on the `usage-data` volume). |
| `AUTH_METHOD` | `jwt` (default — auth-server + AD validation), `ntlm` (legacy detection only, no gate) or `proxy` (Apache Kerberos/GSSAPI). |
| `JWT_SECRET` | **Required in `jwt` mode.** HS256 secret the auth-server signs with and the backend verifies with. The backend refuses to start without it. |
| `JWT_EXPIRES` | Session lifetime before the silent refresh renews it. Defaults to `8h`. |
| `AD_DC` / `AD_BASE_DN` / `AD_BIND_USER` / `AD_BIND_PASSWORD` | Active Directory (LDAP) connection — same values bt-upload-app uses. The bind service account is **required** in `jwt` mode: auth-server exits at startup without it. |
| `AD_DOMAIN` / `AD_LDAP_URL` | Optional overrides for the NetBIOS domain shown in the Windows prompt and the LDAP URL used to validate NTLM (defaults to `ldap://$AD_DC:389`). |
| `WINDOWS_USER` | Legacy `ntlm`/`proxy` fallback identity (sAMAccountName). Ignored in `jwt` mode. |
| `NTLM_ENABLED` / `NTLM_SESSION_SECRET` | Legacy `ntlm`-mode knobs: whether `GET /api/me` challenges, and the session-cookie signing secret. Ignored in `jwt` mode. |

## Sign-in and Windows identity

The two supported modes use the same account normalization and LDAP profile
lookup as BT Upload. A login such as `DOMAIN\\jdoe` or
`jdoe@ad.one-nds.net` is normalized to `jdoe`, then searched with
`(sAMAccountName=jdoe)` across the complete `AD_BASE_DN` subtree. Country or
office OU therefore does not affect detection as long as the account belongs
under that directory base and the server can reach the domain controller.

### Default mode: `AUTH_METHOD=jwt`

The `auth-server` container (ported verbatim from bt-upload-app) is the only
component that *validates* credentials: `express-ntlm` forwards the browser's
NTLM Type 3 message to the domain controller for a SASL bind, so a wrong
password is rejected. It then looks the account up in LDAP and signs an HS256
JWT (`username`, `name`, `email`) with `JWT_SECRET`.

What the user sees:

1. **Domain-joined PC on the intranet** — the handshake completes silently and
   the app opens with their name in the sidebar.
2. **Raw IP / off-domain** — Windows shows its native credential prompt.
   Correct credentials open the app.
3. **Cancelled or wrong credentials** — the app's own sign-in screen, offering
   another Windows attempt or an employee ID + device password form (validated
   by an LDAP bind through `POST /auth/api/auth/login`).

`JwtAuthMiddleware` then requires `Authorization: Bearer <token>` on every
`/api/*` request — only `/api/health` and the docs stay open — so an
unauthenticated browser cannot parse, generate or download anything. The token
lives in `sessionStorage` (gone when the tab closes) and is renewed silently on
activity; a `401` mid-session returns the user to the sign-in screen.

### Legacy mode: `AUTH_METHOD=ntlm`

The pre-auth-server behavior, kept for reference and offline development. Only
`GET /api/me` starts the browser handshake and a signed 24-hour cookie carries
the identity afterwards; **detection failure leaves the app usable
anonymously**. It parses the username without cryptographically validating it,
so it identifies rather than authenticates — do not use it as a gate.

### Apache/Kerberos mode: `AUTH_METHOD=proxy`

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
| `POST /api/parse-csv` | CSV upload → address rows and an `upload` activity row. |
| `POST /api/generate` | Pins + region + filename → KMZ download and a `download` activity row. |
| `POST /api/usage` | Anonymous usage ping (replaces the macro's never-configured Firebase logging). Stamped with the detected user when known. |
| `GET /api/me` | Current Windows/AD profile of the signed-in user — account, display name, email, DN, groups and identity source. |

All `/api` endpoints except `/api/health` require the Bearer token. The sign-in
gateway itself is proxied under `/auth/` — see [auth-server/README.md](auth-server/README.md).

## Feature parity with the v3 macro

Everything the macro did, same rules, same output:

- KMZ/KML upload (Point placemarks → pins; polygons ignored; names kept as reference)
- CSV bulk import (Street, City, State) with header detection, quoted commas, 200 ms geocode pacing, failure list
- Google Maps view: search + autocomplete, add pin, draggable markers, click marker → jump to its card, auto-fit bounds, zoom cap for single pins
- Pin types: **TMC** (yellow pin + 50 m square polygon, duration, persons), **ATR** (red pin / green when "speed requested", region subtypes, custom duration), **OTHER** (8 stock pushpin colors)
- Custom label per pin (replaces the TMC/ATR/OTHER prefix; `-001` numbering per type always appended)
- Regions: NoCal, SoCal, FL & SE, NE & Mid Atlantic, South Central — controlling ATR subtype presets, duration-field visibility, the speed toggle (South Central only) and the filename template (auto-swapped only if you haven't edited it)
- Bulk "set all pins to one study" with color/label for OTHER
- Clear pins, live name previews, generate & download `<name>.kmz`
- Per-session usage log (Firebase → simple backend JSONL). The macro's
  first-visit "what's your name?" prompt is gone: every visitor is now an
  authenticated AD user, so pings are stamped with their real display name.

### Deliberate improvements

- **ATR duration normalization (bug fix):** v3 built `"48-HR-HR …"` if you typed
  `48-HR` (its own placeholder!) with a subtype selected, but `"48 VOLUME"` if you
  typed `48` without one. Now `48`, `48-`, `48HR` and `48-HR` all yield `48-HR`.
- **Per-pin delete** (v3 could only clear everything).
- **Confirmation before a KMZ/KML upload replaces existing pins** (v3 silently wiped them).
- Styled confirm dialogs and toasts instead of `window.confirm`; step-guided
  sidebar with a locked Settings section until pins exist; live TMC/ATR/OTHER
  count chips; map empty-state; export-name preview strip; graceful "map
  unavailable" mode (upload → tag → export still works without a Maps key).

## Project layout

```
app/
├── docker-compose.yml      # frontend :8080, backend :8001→8000, auth-server, db, volumes
├── .env / .env.example
├── auth-server/            # Node NTLM→AD→JWT gateway (ported from bt-upload-app)
│   ├── auth-server.js      # /api/auth/{ntlm,login,refresh,me}
│   └── auth-utils.js
├── backend/
│   ├── app/
│   │   ├── main.py         # FastAPI app + CORS + the AUTH_METHOD middleware
│   │   ├── jwt_auth.py     # default gate: Bearer JWT required on every /api call
│   │   ├── ntlm_sso.py     # legacy AUTH_METHOD=ntlm identity (no gate)
│   │   ├── proxy_auth.py   # AUTH_METHOD=proxy (Apache Kerberos X-Remote-User)
│   │   ├── routes.py       # /api endpoints
│   │   ├── config.py       # .env settings, including PostgreSQL config
│   │   ├── database.py     # PostgreSQL engine, migrations, activity inserts
│   │   ├── migrations/     # ordered, idempotent SQL migrations
│   │   ├── constants.py    # regions, subtypes, colors, templates (single source of truth)
│   │   ├── models.py       # Pydantic models (camelCase JSON)
│   │   ├── naming.py       # pin-name builder (port of v3 buildName)
│   │   ├── geometry.py     # 50 m square ring, JS-identical float formatting
│   │   ├── kml_io.py       # KMZ/KML/CSV parsing
│   │   └── kmz_builder.py  # KML/KMZ generation (byte-compatible with v3)
│   └── tests/              # 101 tests incl. the auth gate, database and golden round-trip coverage
└── frontend/
    ├── src/
    │   ├── App.tsx         # state + orchestration
    │   ├── auth.ts         # JWT storage, NTLM/password sign-in, authFetch
    │   ├── naming.ts       # live-preview mirror of backend naming (keep in sync!)
    │   ├── api.ts / maps.ts / types.ts
    │   └── components/     # AuthGate/SignInScreen, MapCanvas, PinPanel, PinCard, Search/Upload/Settings panels, dialogs, toasts
    └── nginx.conf          # serves SPA + proxies /api → backend, /auth → auth-server
```

## File activity database

The backend automatically applies pending migrations at startup. To migrate
manually, run `python scripts/migrate.py` from `app/backend`. The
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
