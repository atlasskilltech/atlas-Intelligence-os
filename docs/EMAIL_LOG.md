# Email Log & Block List (contract v1, IntelligenceOS side)

**Page:** Plugins → **Email Log** tab (`/connectors#email-log`, admins only), next to the super memory tab. The old `/email-log` address redirects there.

## Ingest — `email.sent`
Portals send `email.sent` over their EXISTING signed event channel
(`POST /api/connectors/projects/<id>/events`, `x-atlas-signature: sha256=<HMAC>`).
Any envelope the agent events already use is accepted; the time is read from
`occurredAt` | `at` | `timestamp` | `x-atlas-timestamp`, the rows from `data.emails`,
and the portal is the PROJECT the callback belongs to — never a body field.
Bad signature → 401; a delivery id seen before → ignored (`duplicate: true`).

## Store
`src/lib/emailLog/emailLogStore.js` — one JSON-lines file per IST day
(`DATA_DIR/email-log-YYYY-MM-DD.jsonl`), 90-day retention (old files deleted),
≤ 50 MB per day, ≤ 200 rows per event. No bodies or attachments.
Rows are written under the mirror lock before the delivery is marked seen.

## Block list
`src/lib/emailLog/emailBlocklist.js` — `DATA_DIR/email-blocklist.json`.
Pushed (`POST <baseUrl><manifest.emailBlocklist.push>`, project key) to every
connected portal that advertises `emailBlocklist`, on every add / remove, on
(re)connect / Re-check access, and from "Push block list now". Body:
`{ version, blocked: [{ email, reason, by, at }] }` — replaces the portal's list.
Each portal's last push outcome is shown on the page.

One-time seed (owner instruction, Dec 2026): `heena.thakkar@` and
`hina.thakkar@atlasuniversity.edu.in`, reason "Blocked at owner's request", by
`system`. Guarded by `seeds.thakkar_owner_request_v1` — removing them is final.

## API (admins only)
- `GET /api/email-log?portal&kind&status&from&to&q&limit&offset`
- `GET /api/email-log/export?…` (CSV)
- `GET|POST|DELETE /api/email-log/blocklist` (DELETE `?email=`)
- `POST /api/email-log/blocklist/push`
