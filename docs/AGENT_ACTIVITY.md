# ATLAS Agent Avatars & Live Activity — shared spec v1 (Nov 2026)

Goal (operator ask): every agent has its own persona icon (round cartoon avatar), and
IntelligenceOS's super agent NEXUS can see, at any time, what every portal agent is doing.
Applies to all eight repos; same rules everywhere, adapt only plumbing. Builds on
AGENT_ETIQUETTE_AND_MEMORY.md and the existing Agent API §2b events.

Avatars (final, approved art): `public/agents/<name>.svg` in this repo
(nexus, aila, kairo, voya, nova, mira, sage, arya, orin, iris, lyra, tara). 
Copy the files byte-for-byte; never redraw them.

| Agent | Role label | Colour |
|---|---|---|
| NEXUS | Super Agent · IntelligenceOS | #4f46e5 |
| AILA | Lead Assistant · CRM | #059669 |
| KAIRO | Placements · Career Services | #d97706 |
| VOYA | Global Mobility · International | #0284c7 |
| NOVA | Insights · Dashboard | #7e22ce |
| MIRA | People Partner · HRMS | #db2777 |
| SAGE | Learning Guide · LearnX | #0f766e |
| ARYA | Admissions Guide · Admissions | #ea580c |
| ORIN | Purchasing · Procurement | #1d4ed8 |
| IRIS | Web Analyst · Web Insight | #0891b2 |
| LYRA | Research Guide · Research Publication | #be123c |
| TARA | Tech Desk · TechTrack | #334155 |

## C1. Avatar in each portal
- Copy ONLY your agent's SVG into the repo's static folder (e.g. public/img/agents/<name>.svg).
- Use it where the agent shows itself to a person: the agent page title/header, the agent's
  chat message avatar, and its floating launcher/pop-up title if one exists. Keep text alt
  "<NAME>". Keep any generic "AI" icon the repo's rules require for NON-persona places (e.g.
  CRM's sidebar group); where a repo rule says "one icon everywhere" (CRM agent-icon.ejs), extend
  that ONE partial with a persona option rather than adding a second drawing path.
- Expose it to IntelligenceOS: manifest `agent.avatarUrl` (absolute URL) — optional; NEXUS
  ships its own copies, so this is only a nicety.

## C2. Activity recorder (one module per repo, e.g. agentActivity.js)
`record({ kind, state, title, ref, count, durationMs, actorRole, link })`
- kind: ask | proposal | action | mission | workflow | brain | memory | alert | intos
- state: started | done | failed | waiting   (waiting = a proposal waiting for a person)
- title: one plain-English line, ≤ 140 chars, NO PERSONAL VALUES: never a lead/student/
  employee/applicant name, email, phone, ID number, or the person's question text. Allowed:
  mission/workflow names, tool names, counts, the asker's ROLE ("a counsellor", "an HR admin"),
  portal entities in aggregate ("12 leads", "3 follow-ups"). Run every title through a scrubber
  that drops emails, 8+ digit runs, Aadhaar/PAN patterns (reuse your memory value filter).
- ref: an opaque id linking started→done (mission run id, proposal id …). id = uuid.
- Persist to the app's own DB (new table/collection `agent_activity`), retention 7 days
  (TTL index / nightly prune), plus nothing else; never on a request's critical path —
  writes are best-effort, detached, and never throw.
- Instrument at minimum: chat/ask answered (kind ask, done, with tool count + duration),
  IntelligenceOS ask (kind intos), proposal prepared (proposal, waiting), proposal
  confirmed/executed/failed/cancelled (action done|failed), mission run (mission
  started → done|failed, title = mission name, count = items found), brain rebuild
  (brain started → done|failed), memory scan (memory started → done|failed, count =
  collections), workflow drafted/activated (workflow done), alerts sent (alert done).
- Coalescing: `ask` events are frequent — the WEBHOOK (C3) for kind ask is coalesced to at
  most one per 30 s per portal, carrying `count` = asks in the window. The DB keeps each row.

## C3. Push: `agent.activity` webhook (existing signed §2b emitter, detached)
Body `{ id, event: "agent.activity", occurredAt, origin, data: { activity: {id, kind, state,
title, ref, count, durationMs, actorRole, startedAt, endedAt, link}, status: <C4 status> } }`.
Sent only when events are registered (IntOS connected). Failures never affect the app.

## C4. Pull: manifest action `<agent>_activity` (GET, risk read, same scope as `<agent>_brain`)
Query: `since` (ISO, optional), `limit` (default 30, max 100). Returns:
```
{ persona, status: { state: "working"|"waiting"|"idle", workingNow: [activity…],
  waitingConfirmations: n, lastActivityAt },
  today: { asks, proposals, actions, missions, failures },   // IST day
  recent: [activity… newest first] }
```
- workingNow = `started` rows < 30 min old with no done/failed for the same ref.
- waitingConfirmations = live proposals awaiting Confirm (from the repo's proposal ledger,
  not expired). Org-wide count only — no details of whose.
- state = working if workingNow non-empty, else waiting if waitingConfirmations > 0, else idle.
- With `X-IntelligenceOS-User` set, apply the repo's normal visibility rules (a scoped person
  sees only their own rows); with no user header (connecting key) return the org view.
- Optional `scope: "org" | "own"` says which view was returned. IntelligenceOS keeps it per
  project; `own` puts a warning in the agent's Agent Network drawer (only the "Super memory
  runs as" account's own activity is visible) and a note in the `agents_activity` tool output.

## C5. IntelligenceOS (NEXUS) — Agent Network
- Store `agent.activity` in the project mirror (status + ring of 200), and poll each connected
  project's `<agent>_activity` when its mirror is older than 60 s (cached, bounded, failures
  recorded per project as "unreachable").
- New page "Agent Network" (/network, admin + any signed-in user read): radial layout, NEXUS
  avatar centre, the seven portal avatars around (unconnected ones greyed "Not connected"),
  name + role under each, status ring (green pulse working · amber waiting · grey idle · red
  unreachable), animated dashed line NEXUS↔agent while working; live feed panel ("What's
  happening now") polling every 5 s; click an agent → drawer with status, waiting
  confirmations (link to the portal's confirm_url), today's counts, recent activity, brain /
  memory freshness, Open portal. NEXUS's own runs show as NEXUS activity.
- NEXUS tool `agents_activity` so a person can ask "what are my agents doing right now?".
- Agent Autonomy Standard (hub side, Dec 2026):
  - The scheduler tick also pulls every connected portal's `<agent>_activity` in the background,
    at most every 5 min per project (`backgroundPull`), as the portal agent's owner email from the
    manifest, else "super memory runs as" — the feed no longer depends on an open Network page.
  - States: working · waiting (live items only) · **active** (newest real activity < 15 min) · idle ·
    unreachable. A status may carry `waitingForOwner`, `oldestWaitingAt` and
    `mission_health: { lastDailyRunAt, lastDailyOk, missionsEnabled }`; the drawer shows them.
  - Feed: up to 60 rows, at most 10 per agent; plain IntelligenceOS reads (brain / memory /
    activity / manifest / health) are dropped.
  - Waiting NEXUS approvals are expired (7 days) on every scheduler tick.
  - Number check (`src/lib/engine/numberCheck.js`) on chat answers and run summaries: figures not
    found in the turn's tool results → one re-ask, then a "Note: N figure(s)…" line.
  - Seeded once (by fixed key, enabled, created as the first admin, NO approver set): "Network daily
    briefing" (daily 07:15 IST) and "Network watcher" (hourly, alerts only on a problem). Their
    emails (and approval emails) go to the approver / backup a person names on the agent, else the
    Tech mailbox (`TECH_COPY_EMAIL`, default tech@atlasuniversity.edu.in) — never to the admin the
    seed ran as (`src/lib/agents/agentMailRecipients.js`, owner rule Dec 2026).
- Avatars as static files + an `AgentAvatar` React component; reuse on Plugins/project cards
  and the NEXUS voice/chat header.

## Delivery
Tests offline (stubbed DB/model): title scrubber drops personal values, status derivation,
coalescing, manifest action gated by scope, webhook signed + detached, avatar wired.
Commit on `claude/confident-shannon-ow37sd` (pull first; if the remote branch moved, merge),
trailers:
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01VP68HmC6BNYnvLbNfzXCJ2
Push with retries. No PR. No model ids in code/commits. Edit only your own repo.
