# auth-server — NTLM → AD → JWT gateway

Ported verbatim from `bt-upload-app/auth-server`, so both apps sign in the same
way and against the same directory. It is the only piece that *validates*
Windows credentials: `express-ntlm` forwards the browser's NTLM Type 3 message
to the domain controller (`AD_LDAP_URL` + `AD_BASE_DN`) for a SASL bind, so a
wrong password is rejected rather than merely parsed.

Routes (nginx proxies them under `/auth/`):

| Route | Purpose |
| --- | --- |
| `GET  /api/auth/mode` | Is this client inside the NDS network (`INTERNAL_NETWORKS` vs `X-Real-IP`)? The frontend runs the NTLM handshake only when this says so, so outside users never meet the browser's Windows password box. |
| `GET  /api/auth/ntlm` | Browser NTLM handshake → AD validation → LDAP lookup → JWT. Silent on domain-joined PCs; a native Windows prompt on raw IP. |
| `POST /api/auth/login` | The app's own sign-in form: `{ username, password }` → JWT. Checked against the external accounts in `app_users` first (people we issue an account to — no AD entry), then against AD by LDAP bind. |
| `POST /api/auth/refresh` | Renews a still-valid (or recently expired) JWT — no prompt, no reload. |
| `GET  /api/auth/me` | Decodes the Bearer JWT and returns the profile. |
| `GET  /health` | Container healthcheck. |

Only an **external** sign-in touches the database, and only to stamp
`last_login_at` on the row the credentials just came from. Staff sign-ins (NTLM
or AD password) write nothing: `app_users` holds external accounts only, and
`file_activity.created_by` is what records who uses the app. The stamp is
best-effort — a database that is down logs a warning and never blocks a sign-in.

The JWT is HS256-signed with `JWT_SECRET`, which the FastAPI backend shares so
`JwtAuthMiddleware` can verify it. Required env: `JWT_SECRET`, `AD_BIND_USER`,
`AD_BIND_PASSWORD` — the container exits at startup if any is missing.
