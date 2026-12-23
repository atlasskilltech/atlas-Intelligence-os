# ATLAS Agent Page Standard (draft 1 — 21 Dec 2026)

One page, the same in every portal, for all 11 portal agents: AILA (CRM), KAIRO (Career Services),
VOYA (International), MIRA (HRMS), NOVA (Dashboard), SAGE (LearnX), ARYA (Admissions), ORIN
(Procurement), TARA (TechTrack), IRIS (Web Insight), LYRA (Research).

The back-end rules every agent already follows stay in `docs/ATLAS_AGENT_STANDARD.md` (each portal) and
`docs/AGENT_API_SPEC.md` (IntelligenceOS). This file is about **what a person sees and can do** on the
agent's page. Only the persona, colour, avatar, data and wording of examples differ per portal;
labels, order, behaviour and limits are the same everywhere.

Built from an audit of 9 portals (IRIS and LYRA could not be audited: their code is not reachable from
this workspace). The gap table is at the end.

---

## 1. Layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ HEADER  avatar · NAME · meaning · tagline   ● status   n of m today          │
│         [New chat] [Re-read] [What I can do] [Connect AI tools] [Settings]   │
├───────────────┬──────────────────────────────────────────────────────────────┤
│ LEFT RAIL     │ MAIN                                                         │
│ History       │  Good morning, <first name>!                                 │
│ Waiting for   │  capability cards · starter chips                            │
│   you (n)     │  What I noticed (as of …) [Re-read]  … [Ask] [Prepare fix]   │
│ Inbox (n)     │  … conversation …                                            │
│ Missions      ├──────────────────────────────────────────────────────────────┤
│ Runs by       │ COMPOSER  [Chat|Agent] [Ask me first|Just do it] Replies in ▾│
│   itself n/m  │  📎  🎙  Ask, or tell me what to do…                    [➤]  │
│ What X did    │  [Text|Talk] Speech ▾ Speed ▾ ● Idle · [Report]             │
│ What I        │  Enter to send · Shift+Enter new line · X can be wrong —    │
│   remember    │  check figures that matter · X only sees what you can open. │
└───────────────┴──────────────────────────────────────────────────────────────┘
```

- Desktop: left rail 300 px, collapsible. Mobile: the rail becomes a drawer behind a ☰ button; the
  composer stays fixed at the bottom.
- Every rail section opens a **drawer** (right side) with the full list; the rail shows the top 3–5
  items and a count. Same drawer component everywhere.
- A **floating launcher** (the avatar, bottom right) on every other page of the portal opens the same
  agent as a slide-over (`?embed=1` of this page). The person can drag it anywhere and it stays there
  (kit 1.8). Where the portal has a header bar, the agent ALSO has a pill (avatar + name) there, opening
  the same slide-over. ORIN's page-control features work in the slide-over.
- The full page lives at `/<portal>/agent` (existing paths stay as redirects).

## 2. Required features (canonical labels)

### Header
| Id | Feature | Rules |
|---|---|---|
| H1 | Avatar, **NAME**, meaning (what the letters stand for), one-line tagline | Approved avatar SVG only. |
| H2 | **Status pill**: `● Ready` / `● Basic mode` (no AI key) / `● Offline` (AI unreachable) | Real health, refreshed every 60 s — not a static dot. |
| H3 | **New chat** | One control only (no second "new session" icon). |
| H4 | **Re-read** `<portal>` | Rebuilds "What I noticed" now (everyone); "Rebuild memory" stays admin-only in Settings. |
| H5 | **Usage**: `n of m questions today` (+ `· n of m changes`), or `No daily limit` | Always visible, all roles. |
| H6 | **What I can do** | Searchable catalogue of every tool, filter "Just look / Change things". |
| H7 | **Connect AI tools** | MCP connection page; on the page, not only in a sidebar. |
| H8 | **Settings** (admins) | Access by role, per-person limits, agent owner + backup, what missions may do on their own, voice, keys, audit. |

### Modes (in the composer bar, remembered per person on the server)
| Id | Feature | Rules |
|---|---|---|
| M1 | **Chat \| Agent** | Chat never changes data. Chat → "Switch to Agent mode" hand-off when asked to act. |
| M2 | **Ask me first \| Just do it** | Default *Ask me first*. *Just do it* shown only if the admin allows it for that role; even then messages, payments, stage changes, deletes, bulk and anything external still ask. Composer hint updates live. |
| M3 | **Replies in**: Auto (like me) / English / हिन्दी / … | Sets the reply language; speech language follows unless changed. Regional-language replies keep the English twin. |

### Left rail
| Id | Feature | Rules |
|---|---|---|
| L1 | **History**: Mine / All users (admins) · All / Agent / Chat · search · rename · pin · delete | Saved on the server per person (retention shown: "kept N days"); an admin opens another person's chat read-only. |
| L2 | **Waiting for you** (count) → drawer *Waiting / Decided* | Shows what this person may decide (owner/backup see agent-made items). Each card: why, before → after, count, reaches outside staff?, can be undone?, Approve / Reject with note. Same items as IntelligenceOS → Approvals. |
| L3 | **Inbox** (count) | Mission reports and messages for the agent; *To do / Done / Everything*; mark read. |
| L4 | **Missions** + New | Templates/library, schedule (IST), On/Off, Run now, Edit, Copy, Log, Delete; "May prepare changes" switch per mission (prepared changes go to Waiting for you). "Weekdays" = Mon–Fri everywhere. |
| L5 | **Workflows** `n/m` | The portal's automations/workflows the agent created or advises on: Active / Inactive, Preview, advice "What your data calls for". |
| L6 | **What `<NAME>` did** | Status tiles Done / Waiting / Did not work / Said no; search; Refresh; admins "Show everyone". |
| L7 | **What I remember** | About you · Org rules (admins) · Teach · Forget; "My memory of the `<portal>` data · as of …". |

### Main
| Id | Feature | Rules |
|---|---|---|
| C1 | Greeting by time of day + first name | Client clock, IST. |
| C2 | Capability cards (4–6) + starter chips per role | Report templates where the portal has them. |
| C3 | **What I noticed** · `as of <time>` · Re-read | Top 6. Each item: **Ask** (fills the question) and, when a fix exists, **Prepare fix →** (creates a proposal into Waiting for you). Shown to everyone who can see the data behind it. |
| C4 | Answers | Tables with Copy / Download CSV, "Show as chart", link lists, reply-choice chips, 👍/👎 with correction (feeds Teach). |

### Composer
| Id | Feature | Rules |
|---|---|---|
| K1 | Attach 📎 (several files), **paste** screenshots, **drag-drop** | Excel, CSV, Word, PDF, PowerPoint, text, pictures; scanned PDFs read as images. Max 5 files. |
| K2 | Voice: **Text \| Talk**, Space to talk, hold-to-talk, Esc stops, talk over to interrupt; **Speech** language; **Speed** 0.75–2×; state pill Idle / Listening / Thinking / Speaking | Text mode never speaks unless 🔊 is on. Person's own speed/language, admin sets defaults. |
| K3 | Hint line | `Enter to send · Shift+Enter for a new line · <NAME> can be wrong — check figures that matter · I only see what you can open.` Max question length 4000 everywhere. |
| K4 | **Report** + **Transcript** | Report mode with templates → PDF; transcript of the chat as PDF. |

### Behaviour (already in the agent standard — the page must show it)
| Id | Feature |
|---|---|
| B1 | Every change is a proposal card with preview (e.g. the email / PO) and expiry; Confirm / Cancel; spoken "yes" only under the voice-confirm limit. |
| B2 | Agent owner + backup decide agent-made changes; a person decides their own. |
| B3 | Access per role: Off / Read / Ask / Full + per-person override; daily questions and changes limits. |
| B4 | Audit log of every agent action, visible to admins in Settings. |
| B5 | IntelligenceOS: ask / brain / memory / activity / advice + §2d approvals + signed events. |
| B6 | Missions turn findings into proposals (never direct writes), no duplicates while waiting, no repeat for 14 days after a person said no; rejection notes reach the agent. |
| B7 | Basic mode when no AI key: fixed-rule answers + setup steps for admins. |
| B8 | One switch turns the agent off for everyone (emergency). |

## 3. Shared implementation (recommended)

Building this nine times by hand will drift again. Instead:

1. **One UI kit** `atlas-agent-ui` (plain JS + CSS, no framework, ~1 file each, themeable by the
   persona colour) — kept in IntelligenceOS and copied into each portal's `public/` (TechTrack mounts it
   from a React wrapper). It renders everything above from a config object.
2. **One page contract**: each portal serves the same small set of JSON endpoints under
   `/<portal>/agent/ui/…` — `boot` (persona, user, limits, modes, permissions), `history`, `waiting`,
   `inbox`, `missions`, `automations`, `activity`, `memory`, `noticed`, `ask` (stream), `confirm`,
   `cancel`, `voice/*` — mapped onto what the portal already has. Most portals have 70–90 % of these
   already; the work is mostly shape, not new logic.
3. A **conformance test** in each portal checks the endpoints and the canonical labels, like the
   existing agent-standard checks.

## 4. Gap table (✅ present · 🟡 partial · ❌ missing · ? not audited)

| | AILA | KAIRO | VOYA | MIRA | NOVA | SAGE | ARYA | ORIN | TARA |
|---|---|---|---|---|---|---|---|---|---|
| Full agent page | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ panel only | ❌ panel only |
| H1 name + meaning | ✅ | 🟡 | 🟡 | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 |
| H2 real status | 🟡 | ❌ | 🟡 | ❌ | 🟡 static | ❌ | 🟡 | 🟡 | ✅ |
| H3 New chat | ✅ (2 controls) | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ | ✅ |
| H4 Re-read | 🟡 | ❌ | 🟡 | 🟡 | ❌ | 🟡 | 🟡 | ❌ | ❌ |
| H5 usage visible | 🟡 hidden | ✅ | ❌ | 🟡 | ✅ | ❌ | ✅ | ❌ | ❌ no limits |
| H6 What I can do | 🟡 | ✅ | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 |
| H7 Connect AI tools | 🟡 sidebar | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 | ❌ no MCP |
| H8 Settings | ✅ | ✅ | 🟡 | 🟡 | ✅ | ✅ | ✅ | 🟡 | 🟡 |
| M1 Chat \| Agent | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| M2 Ask me first \| Just do it | ✅ per device | 🟡 some users | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ (tickets saved w/o confirm) |
| M3 Replies in | ❌ | ✅ | ❌ | ❌ | 🟡 | ❌ | ❌ | ❌ | 🟡 voice only |
| L1 History (Mine/All, filter, search) | ✅ | 🟡 no filter | ❌ | 🟡 | 🟡 opt-in | ❌ none | ❌ none | ❌ none | 🟡 |
| L2 Waiting for you | ✅ | ✅ | ✅ | 🟡 | ✅ | 🟡 | 🟡 owner can't see | 🟡 | 🟡 |
| L3 Inbox | ❌ | ✅ | ❌ | ❌ | ❌ | 🟡 | ✅ | 🟡 | ❌ |
| L4 Missions | ✅ | 🟡 "Workflows" | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 chat only | 🟡 no + New |
| L5 Workflows n/m | 🟡 | ✅ | ❌ | 🟡 | 🟡 | ❌ | 🟡 | 🟡 settings | 🟡 |
| L6 What X did | ✅ | ✅ | ✅ | 🟡 | 🟡 | 🟡 | ❌ | ❌ | ❌ |
| L7 What I remember | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 chat only | ❌ |
| C2 cards + chips | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 | ✅ | ✅ |
| C3 What I noticed + Prepare fix | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 fix, no re-read | 🟡 | 🟡 | 🟡 | ❌ |
| K1 attach + paste + drop | ✅ | ✅ | ✅ | 🟡 | 🟡 1 file | 🟡 1 file | 🟡 | 🟡 | 🟡 pictures |
| K2 voice (own speed + language) | ✅ | ✅ | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 |
| K3 hint + "can be wrong" | ❌ | 🟡 | 🟡 | 🟡 | ✅ | ❌ | ❌ | 🟡 | ❌ |
| K4 Report + transcript | ✅ | 🟡 | 🟡 .txt | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 | 🟡 |
| B1–B4 proposals, owner, access, audit | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 | ✅ | ✅ | 🟡 |
| B5 IntelligenceOS + §2d | ✅* | ✅ | ✅ | ✅* | ✅ | ✅ | ✅ | ✅ | 🟡 no §2d |
| B6 missions propose fixes | ✅ | ✅* | 🟡* | 🟡* | ✅* | 🟡* | ✅ | ✅* | ✅ |

\* in progress on branch `claude/approvals-inbox` in that portal.

**Best reference per area:** header + composer → NOVA/AILA; modes + history + transcript → AILA;
Waiting/Inbox/Runs-by-itself drawers + replies-in + catalogue → KAIRO; memory + per-person limits → MIRA;
voice → AILA/ORIN; page control + previews → ORIN.

## 5. Bugs found during the audit (fix while standardizing)

- MIRA reads every answer aloud even in Text mode; its welcome says it never changes anything without
  Confirm, which is untrue under Full access; chat rename route has no UI.
- AILA: duplicate `id="agAuto"`; two "new chat" controls, one with a refresh icon.
- KAIRO: composer hint does not update when Ask me first / Just do it is switched; a code comment says
  IntelligenceOS changes are never carried out, but they are.
- VOYA: mission dialog says missions only read (they can prepare changes); rename/delete chat routes
  have no UI; IntelligenceOS `ask` is a GET that changes data (should be POST).
- ARYA: "missions are read-only" text is stale; owner/backup can't see agent-made items in "Changes
  waiting for you"; the speak button is rendered but always hidden.
- SAGE: no chat history or New chat; automation-advice API has no UI; Missions tab (with Inbox) vanishes
  when a role has missions off; 2000-character limit (others 4000); "weekdays" = Mon–Sat.
- NOVA: online dot is static; history empty unless "Save my chats" is switched on.
- TARA: new tickets are saved with no confirm; no Chat/Agent mode, no MCP, no limits.

## Menu bar and section pages (kit 1.3.0)

Every agent page has ONE menu bar under the header, the same items in the same order on every portal:

💬 Chat · ⏳ Waiting for you (n) · 📥 Inbox (n, when the portal has one) · 🎯 Missions (on/total) ·
⚙️ Workflows (active/total, when the portal has automations) · 📋 Activity · 🕘 History · 🧠 Memory ·
💡 What I noticed · 🧰 What I can do.

- Each item opens its section as a **full page** in place of the chat (← Back to chat, or Esc, returns).
  This replaces the side drawers of 1.2.
- Each item is a link `?open=<id>` (waiting, inbox, missions, automations, activity, history, memory,
  noticed, catalogue): a page can be bookmarked, shared, or opened in a new tab. Example: KAIRO's
  workflows are at `<KAIRO agent page>?open=automations`.
- The left rail keeps only **History** (recent chats), hidden or shown with ☰.
- The header keeps only New chat, Re-read, Connect AI tools and Settings.

### Section addresses (kit 1.4.0)

A portal that sets `boot.features.pages: true` serves every section at its own path, and the kit uses
those paths for the menu: `<agent page>/waiting`, `/inbox`, `/missions`, `/workflows` (`/automations`
also works), `/activity`, `/history`, `/memory`, `/noticed`, `/capabilities`. Without the flag the
section rides in `?open=<id>`.

### Search, filter, sort and ＋ New workflow (kit 1.5.0)

Every section page carries the same bar: a search box, a filter (e.g. On / Off, Unread, status, kind of
change) and a sort (newest, oldest, name, next run …). The choice is remembered per section.
The Workflows page has **＋ New workflow**: name, when it runs, what it does → the agent prepares a
DRAFT (switched off) and the proposal is shown on the same page to approve. Each "What your data calls
for" item has **Make this a workflow**, which opens the same form filled in. A portal can take the form
directly with `boot.features.createWorkflow` (POST `/automations`), and can link its own builder with
`boot.links.workflows`.

### One "describe it" box, and "only when something new" (kit 1.6.0)

- **＋ New workflow** is one box: the person describes it in a few simple words; the agent works out the
  name, the trigger (event, or a schedule that scans for it), the conditions, who is told and the
  wording, and prepares a DRAFT to approve on the same page.
- **Only act / send when something new is found** is on by default, on the New workflow form and on the
  mission form (`onlyWhenAlert` in POST / PATCH `/missions`). A run that finds nothing new does
  nothing and sends nothing — no "nothing found" report. Each portal honours `onlyWhenAlert` when a
  mission runs, and serves it back on the mission (`onlyWhenAlert`).
- **On / off from the Workflows list (kit 1.7).** A workflow item the portal marks `canToggle: true`
  gets a **Switch on / Switch off** button. The kit POSTs `/automations/:id/on` or `/off` (the item's
  own `id`, URL-encoded) and expects `{ item: { on } }` back; an error answer is shown as a toast. The
  portal sets `canToggle` only for items this person may switch, using the same permission as the
  thing behind the item (a mission's on/off, a rule's switch). Items without it keep the On / Off pill
  and the Open link only.
