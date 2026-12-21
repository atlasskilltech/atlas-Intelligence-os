# ATLAS Agent API — v1.1 (`atlas-agent-api/1`)

How any ATLAS project (CRM, ERP, LMS…), **in any language or framework**, lets IntelligenceOS
agents use it with a key. A working reference is in `examples/agent-api-node/`
(`node examples/agent-api-node/server.mjs`).

## In short

1. The project's admin creates a **key for IntelligenceOS** and ticks what it may do.
2. In IntelligenceOS → **Connectors → Connect project**, the admin enters the project name,
   the Agent API URL and the key.
3. IntelligenceOS calls `GET <url>/manifest`. The project answers with **only the actions this key
   allows**. They appear on the project's card ("View access").
4. Agents call those actions. Every request carries the key; the project checks it **every time**.

## 1. Keys (inside the project)

| Rule | Why |
|---|---|
| Random, at least 32 characters, e.g. `atl_` + 24 random bytes (base64url) | Can't be guessed |
| Show it **once**; store only `sha256(key)` | A database leak doesn't leak keys |
| Each key has a name and **scopes** (checkboxes), e.g. `leads.read`, `leads.write` | Least privilege |
| Offer presets: **Read only** (default), **Read + write** | Simple for admins |
| **Never** give keys delete, password, payment or bulk-export rights | Too dangerous for agents |
| Optional: expiry date, allowed IPs (the IntelligenceOS server), revoke button | Control |
| Show "last used" | Spot unused keys |

## 2. Requests

- Base URL: anything, e.g. `https://crm.atlasuniversity.edu.in/agent-api`. HTTPS required
  (plain HTTP only for internal hosts the IntelligenceOS admin allows).
- Every request: `Authorization: Bearer <key>`.
- IntelligenceOS also sends `X-IntelligenceOS-Agent` (agent name) and `X-IntelligenceOS-Run` (run id).
  Log them with each request.
- Responses are JSON. Errors: `{ "error": "message" }` with a proper status.

| Status | Meaning |
|---|---|
| 200 / 201 | OK |
| 400 | Bad parameters (message explains) |
| 401 | Key missing, wrong, expired or revoked |
| 403 | Key is valid but not allowed to do this action |
| 404 | Unknown action or record |
| 429 | Too many requests |

## 2a. Acting as the user (required)

Every project acts as a **named person** (owner rule, Dec 2026 — the old per-project "acts as the
signed-in user" switch is gone). IntelligenceOS sends one more header on every action call:

```
X-IntelligenceOS-User: <email of the signed-in user, or of the agent's OWNER for agent runs>
```

- The project **must refuse** any data or action call that carries no `X-IntelligenceOS-User`:
  `403 { "code": "USER_REQUIRED", "error": "IntelligenceOS must name the signed-in user …" }`. It must
  never fall back to an admin, a "run as" account, the key's issuer or "the key itself".
- Only these may run on the key alone, and must return no user data: `GET /manifest`, health/metadata,
  `POST /connect` (callback registration — no snapshot of users' agents), the IntelligenceOS-agents
  push, and a TechTrack ticket feed consumed by a separate system.
- On action calls and on the per-user manifest. For scheduled/background runs it is still the agent's
  owner, never the person who pressed Run.
- `GET /manifest` **without** the header (the admin connecting) → everything the key allows.
  **With** the header → only what that user may do (key scopes ∩ the user's own permissions).
  IntelligenceOS caches a user's manifest for 10 minutes and shows the planner only those actions.
- Unknown, inactive or not-permitted user → `403 { "error": "plain-language reason" }`. IntelligenceOS
  shows that reason to the user and does **not** mark the project as broken. `401` still means the key
  itself is bad (the project is then marked "Needs attention").
- Match users by email, case-insensitively. Emails must be the same in both apps.
- Security: the key lets its holder name any user, so keep it in IntelligenceOS only, restrict it by
  IP (the IntelligenceOS server), give it an expiry and revoke it if in doubt. Signing the header with
  the same key would not add protection, because whoever has the key could sign too.

### Links that finish the work in the project

A write action may prepare something for a person to finish in the project instead of doing it
directly. Return one of these (at the top level or nested up to 3 levels):

| Field | Meaning | Shown in IntelligenceOS as |
|---|---|---|
| `draft_url` | A draft the person checks and submits | "Open draft in <project>" |
| `confirm_url` | An action the person confirms | "Confirm in <project>" |

Only `https` links on the project's own host are shown (anything else is ignored). The owner also
gets a dashboard notification. Short-lived confirm links are fine; the run page says they expire.

## 2b. Two-way sync of the project's own agents (optional)

Projects that run agents of their own (ATLAS CRM: AILA missions and workflows; ATLAS Career
Services: Uni-AI Agent routines and Placement CRM workflows) can keep IntelligenceOS in sync.
Their manifest adds:

```json
"events": { "register": "/connect", "types": ["agent.created", "agent.activated", "agent.run.completed"] }
```

- After connecting (and on every "Re-check access" or key replacement) IntelligenceOS POSTs
  `{ "callbackUrl", "webhookSecret", "platformName" }` to `<baseUrl><register>` with the key.
  The callback is `<APP_URL>/api/connectors/projects/<id>/events`; `APP_URL` must be set.
- The project POSTs events there: `{ id, event, platform, origin, occurredAt, data }` with
  `x-atlas-signature: sha256=<hex HMAC-SHA256 of the raw body>` using that secret. Unsigned or
  wrongly signed events are refused (401); events older than 15 minutes are refused; a repeated
  `id` is ignored.
- Events: `agent.created | updated | activated | deactivated | deleted` (`data.agent`),
  `agent.run.completed` (`data.agent`, `data.run`, `data.answer`), `agents.snapshot`
  (`data.agents[]`), `policy.updated`, `connector.ping`.
- The project page shows the agents with Activate / Deactivate / Run buttons. They call the
  project's own `list_agents`, `activate_agent`, `deactivate_agent` and `run_agent` actions, so the
  key's scopes still decide what is possible. "Refresh from <project>" rebuilds the list from
  `list_agents` if events were missed.
- What a project implements for this: §2b.1.
- Connect form presets: **ATLAS Career Services**, **ATLAS CRM** and **ATLAS International (VOYA)**
  fill the name and the `/api/intos/v1` URL (the International preset also ticks "acts as the signed-in
  user": VOYA runs with each person's own portal permissions); the key is generated on that portal's IntelligenceOS Connector settings page.

### 2b.1 What a project implements for 2b (ATLAS Procurement, ATLAS Dashboard)

- **`POST /connect`** (any valid key; no `X-IntelligenceOS-User` needed). Body
  `{ callbackUrl, webhookSecret, platformName }`. `callbackUrl` must be `https://` (plain `http://`
  only for `localhost` / `127.0.0.1`), at most 500 characters; `webhookSecret` 16–200 characters.
  The project stores both **per key** (a later call replaces them), answers `{ "ok": true }`, and
  then (in the background) sends one `agents.snapshot` event.
- **Actions** in the manifest:
  - `list_agents`: `GET /agents` (risk `read`), answering `{ "agents": [Agent] }`. Listed for every key.
  - `activate_agent`, `deactivate_agent`, `run_agent`: `POST /agents/{agentId}/activate | deactivate | run`,
    with one path param `agentId`. Listed **only** when the key has the project's "manage agents" scope.
    Each answers `{ "agent": Agent, "warnings"?: [string] }`. `run_agent` also answers
    `"run": { "status": "completed" | "failed", "error"? }` and an optional `"answer"` (short text).
- **Agent object**: `{ id, kind, name, description, active, status, source: "project", scheduleText,
  owner: { name, email } | null, lastRunAt, lastStatus, nextRunAt, capabilities: { activate, deactivate, run } }`.
  `id` matches `^[A-Za-z0-9_\-:.]{1,80}$`.
  Optional, shown in Plugins → **Automations** (send them so admins see who made what, and when):
  `createdAt`, `updatedAt` (ISO time), `createdBy`, `updatedBy` (`{ name, email }` or an email),
  `trigger` (`"schedule"`, `"event"` …), `url` (opens it in the portal, `https://`), `lastError`,
  `runCount`, `failCount` (integers), and `details` (up to 20 `label → short text` pairs, e.g.
  `{ "Audience": "Counsellors", "Threshold": "Score < 50" }`). Without `createdBy`/`createdAt` the tab
  shows the owner and the time IntelligenceOS first saw the automation (or its `agent.created` event).
  A `draft` status shows as Draft; an automation removed with `agent.deleted`, or missing from a later
  `agents.snapshot` / `list_agents`, stays listed as Deleted (last 200 per portal).
- **Events**: on every change to one of its agents the project POSTs to every registered
  `callbackUrl`: body `{ id: <uuid>, event, platform: <project name>, origin: "project",
  occurredAt: <ISO time>, data }`, headers `Content-Type: application/json`,
  `x-atlas-signature: sha256=<hex HMAC-SHA256(webhookSecret, raw body)>`, `x-atlas-timestamp: <occurredAt>`.
  Fire and forget (10 s timeout). A failed delivery never breaks the project's own flow.

## 2c. IntelligenceOS agents shown inside the project (optional)

The other direction: a project can list the IntelligenceOS agents that use it. The manifest adds:

```json
"intosAgents": { "push": "/intos-agents" }
```

- IntelligenceOS POSTs to `<baseUrl><push>` with the project key (`Authorization: Bearer`, no
  `X-IntelligenceOS-User`). Body:
  - `{ "event": "agents.snapshot", "occurredAt", "platformName", "agents": [IntosAgent] }`: replaces
    every stored IntelligenceOS agent **for this key**. Sent on connect, on every "Re-check access"
    and by "Send agents now" on the project page.
  - `{ "event": "agent.upserted", "occurredAt", "platformName", "agent": IntosAgent }`: created,
    edited, activated, paused, resumed or ran.
  - `{ "event": "agent.deleted", "occurredAt", "platformName", "agentId": "ag_…" }`: deleted, or it no
    longer uses this project.
- **IntosAgent**: `{ id: "ag_<12 hex>", name, description, status: "draft" | "active" | "paused",
  trigger: "manual" | "schedule" | "webhook", scheduleText, owner: { name, email } | null,
  writes: boolean (it may change data in the project), lastRunAt, lastStatus, updatedAt, url }`.
  Strings are bounded (name 150, description 500, url 500). `url` opens the agent in IntelligenceOS.
- An agent is pushed to a project when it uses an ATLAS-project tool (`atlas_project.read` /
  `atlas_project.write`) and its "Projects" list is empty (= all) or names that project.
- The project answers `{ "ok": true, "stored": <n> }`, keeps the rows in its own table keyed by
  (key, agent id), and shows them read-only to its administrators ("IntelligenceOS agents").
  Pushes are best effort; the last outcome is shown on the IntelligenceOS project page.

## 2d. Approvals: the agent's proposed changes, decided in IntelligenceOS (required for portal agents)

A portal agent never changes data on its own: it **proposes** (CRM `AgentAction`, the other portals'
equivalents) and a person confirms. 2d lets that person decide from **IntelligenceOS → Approvals**, one
inbox for every portal, instead of opening each portal. The portal keeps every rule it has today: it
runs an approved change through its own confirm path, AS the named person, with all its permissions,
scopes, daily limits and owner/approver rules.

### Manifest actions (listed when the key has the portal's "manage agents" scope)

| id | method · path | risk | answers |
|---|---|---|---|
| `list_pending_actions` | `GET /actions/pending` (query `limit`, default 200) | read | `{ "actions": [Proposal] }` — what is still waiting that **the named user may decide** |
| `approve_action` | `POST /actions/{actionId}/approve`, body `{ "note"?: string }` | write | `{ "action": Proposal, "result"?: { "status", "summary", "error"? } }` after running it |
| `reject_action` | `POST /actions/{actionId}/reject`, body `{ "note"?: string }` | write | `{ "action": Proposal }` |

- All three need `X-IntelligenceOS-User` (§2a). Approve/reject act **as that person**: 403 with a plain
  reason when they may not decide it (not the owner/approver, outside their scope, over a limit).
- **409** when the action is no longer waiting (already decided, cancelled or expired).
- Approve runs it synchronously when it is quick, otherwise answers `status: "running"` and reports the
  outcome with `action.decided`.
- Store `note` with the decision. On reject, the note is what the agent learns from (Phase 3).
- IntelligenceOS treats these three ids as **human-only**: they are never offered to the planner, NEXUS
  chat or any agent run, so no agent can approve its own proposal.

### Events (the signed §2b emitter)

- `action.proposed` — `data: { "action": Proposal }` (or `"actions": [Proposal]`, at most 200) when the
  agent prepares a change that waits for a person, from **any** source (chat, mission, watcher, advisor,
  IntelligenceOS).
- `action.decided` — `data: { "action": Proposal }` whenever its status leaves `proposed`, whoever
  decided it and wherever (in the portal, from IntelligenceOS, expiry).

### Proposal object

```json
{
  "id": "act_65a1…",              // ^[A-Za-z0-9_\-:.]{1,120}$, stable
  "kind": "reassign_leads",         // the portal's own action name
  "title": "Reassign 12 untouched leads to Neha",
  "summary": "12 leads have had no contact for 24 h …",
  "status": "proposed",             // proposed | running | done | partial | failed | cancelled | expired
  "category": "assign",             // note | task | reminder | assign | update | stage | message | payment | delete | bulk | config | other
  "audience": "internal",           // internal = only staff are affected/messaged; external = students, parents, vendors, anyone outside
  "count": 12,                      // records changed or people messaged
  "reversible": true,               // can a person undo it in the portal?
  "agentOriginated": true,          // the agent prepared it itself (mission / watcher / advisor / IntelligenceOS), not a person's chat request
  "origin": "mission",              // chat | mission | watcher | advisor | intelligenceos | …
  "agentName": "AILA",
  "requestedBy": { "name": "Komal M", "email": "komal@…" },   // whose request / whose mission
  "createdAt": "…", "expiresAt": "…",
  "evidence": "142 leads not opened for 24 h (brain, 21 Dec 02:00)",   // why — the count it came from
  "preview": {
    "lines": ["Leads: Kanishka, Kavya Kapoor, … +9"],
    "changes": [{ "record": "Lead Kanishka", "field": "Owner", "from": "Priya", "to": "Neha" }]
  },
  "url": "https://…/crm-agent?panel=activity&action=act_65a1…",   // the same item in the portal
  "dedupeKey": "reassign_untouched:2026-12-21",                    // same key = the same idea proposed again
  "decidedBy": { "name", "email" }, "decidedAt": "…",
  "result": { "status": "done", "summary": "12 leads reassigned", "error": "" }
}
```

Classify honestly: IntelligenceOS's autonomy policy (Phase 2) never lets anything run by itself whose
`audience` is `external`, whose `category` is `message`, `payment`, `stage`, `delete`, `bulk` or
`config`, that is not `reversible`, or whose `count` is over its limit — so a wrong label is a safety bug.

### Autonomy (IntelligenceOS side, per portal)

An administrator sets each portal's level in **Approvals → Autonomy**: **Observe** (proposals the agent
prepared on its own are rejected automatically, with a note), **Propose** (default: all wait for a
person) or **Act within limits** (the categories `note`, `task`, `reminder`, `assign`, `update` that the
admin ticks are approved automatically when `agentOriginated` is true, `audience` is `internal`,
`reversible` is true and `count` is given and ≤ the limit, up to a daily cap). Anything a person asked for
(`agentOriginated: false`), an `other`/`message`/`payment`/`stage`/`delete`/`bulk`/`config` change, or a
missing `count` always waits. Automatic decisions call the same `approve_action` / `reject_action`
**as the administrator who switched autonomy on** (in `X-IntelligenceOS-User`), so the portal's own
permission checks still apply; a 403 leaves the item waiting for a person. A pause switch stops it at once,
and approvers get an evening summary of what was decided automatically.

### Learning (IntelligenceOS side)

- **Don't ask twice.** When an `agentOriginated` proposal arrives with the same `dedupeKey` as one a person
  rejected in the last 14 days, IntelligenceOS rejects it again **as that person**, with a note quoting
  their earlier reason (`via: "learned"`). A proposal a person asked for is never suppressed. Portals should
  also skip these themselves and keep the rejection note where their agent learns from it — this is the
  hub's safety net. So `dedupeKey` must be stable for "the same fix on the same record(s)".
- **Earn trust.** Approvals → Autonomy shows, per portal and `kind`, how people decided, and after 10
  approvals in a row of an internal, reversible, agent-prepared kind suggests allowing it automatically.
  An administrator decides; nothing is promoted on its own.

### Goal missions (portal side)

A portal agent's standing missions and watchers (untouched leads, overdue tasks, missing data…) turn what
they find into **proposals** — never direct writes — so each fix lands in the Approvals inbox with its
`evidence` (what was found) and `preview` (what would change). One proposal per fix per record set, with a
stable `dedupeKey`, so the next run neither duplicates a waiting one nor repeats a rejected one.

## 3. `GET /manifest`

```json
{
  "spec": "atlas-agent-api/1",
  "project": { "name": "ATLAS CRM", "version": "1.0" },
  "key": { "name": "IntelligenceOS (read only)", "access": "Read only", "expiresAt": null },
  "actions": [
    {
      "id": "search_leads",
      "name": "Search leads",
      "description": "Leads filtered by status or source, newest first.",
      "method": "GET",
      "path": "/leads",
      "risk": "read",
      "params": [
        { "name": "status", "in": "query", "type": "string", "enum": ["new", "contacted", "won", "lost"] },
        { "name": "limit", "in": "query", "type": "integer", "description": "Max rows" }
      ]
    },
    {
      "id": "add_lead_note",
      "name": "Add lead note",
      "description": "Adds a note to a lead.",
      "method": "POST",
      "path": "/leads/{id}/notes",
      "risk": "write",
      "params": [
        { "name": "id", "in": "path", "type": "string", "required": true },
        { "name": "note", "in": "body", "type": "string", "required": true }
      ]
    }
  ]
}
```

- List **only** the actions the calling key's scopes allow.
- `id`: lower-case letters, digits, `_`. `path`: relative to the base URL; `{name}` = path parameter.
- `method`: `GET` for reading, `POST` for changes. `risk`: `read` or `write`.
- `params[].in`: `path`, `query` or `body` (POST only; sent as a JSON object).
  `type`: `string`, `number`, `integer`, `boolean`. Optional `required`, `enum`, `description`.
- Descriptions matter: the agent reads them to choose actions.

## 4. What IntelligenceOS enforces anyway

- Agents can call only actions in the manifest, with only the listed parameters (types and enums checked).
- `POST` actions are always treated as "write". They run straight away, as the named user, with only that user's own permissions in the portal (no approval step in IntelligenceOS or in the portal). Test runs only simulate them.
- `destructive` actions are never imported.
- The key is stored encrypted, never shown again (only its last 4 characters) and never sent to the AI.
- If the project answers 401, the connection is marked "Needs attention" and agents stop using it.
- Every action call carries `X-IntelligenceOS-User`; a call with no known person is never sent, and a
  403 is shown to that user only.

## 5. Checklist for a project team

- [ ] Keys table: `id, name, key_hash, scopes, expires_at, revoked, last_used_at, created_by`
- [ ] Log table: `at, key_id, action, agent, run_id, status`
- [ ] Admin page: create key (name, scope checkboxes / preset, expiry) → show once; revoke
- [ ] Middleware: hash the bearer key, find a non-revoked, non-expired key (constant-time compare), else 401
- [ ] `GET /manifest` filtered by scopes
- [ ] One handler per action: check scope (403), validate input (400), reuse the app's own models and rules
- [ ] Return only the fields agents need (no passwords, tokens, or full personal data unless required)
- [ ] Rate limit per key
