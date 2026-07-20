# auth-server — NTLM → AD → JWT gateway

Ported verbatim from `bt-upload-app/auth-server`, so both apps sign in the same
way and against the same directory. It is the only piece that *validates*
Windows credentials: `express-ntlm` forwards the browser's NTLM Type 3 message
to the domain controller (`AD_LDAP_URL` + `AD_BASE_DN`) for a SASL bind, so a
wrong password is rejected rather than merely parsed.

Routes (nginx proxies them under `/auth/`):

| Route | Purpose |
| --- | --- |
| `GET  /api/auth/ntlm` | Browser NTLM handshake → AD validation → LDAP lookup → JWT. Silent on domain-joined PCs; a native Windows prompt on raw IP. |
| `POST /api/auth/login` | Manual fallback: `{ username, password }` verified by an LDAP bind → JWT. Used by the app's own sign-in form when the browser prompt is cancelled. |
| `POST /api/auth/refresh` | Renews a still-valid (or recently expired) JWT — no prompt, no reload. |
| `GET  /api/auth/me` | Decodes the Bearer JWT and returns the profile. |
| `GET  /health` | Container healthcheck. |

The JWT is HS256-signed with `JWT_SECRET`, which the FastAPI backend shares so
`JwtAuthMiddleware` can verify it. Required env: `JWT_SECRET`, `AD_BIND_USER`,
`AD_BIND_PASSWORD` — the container exits at startup if any is missing.
