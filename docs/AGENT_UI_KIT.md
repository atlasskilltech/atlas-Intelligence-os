# atlas-agent-ui — the shared agent page (kit + contract)

The one agent page every ATLAS portal uses (layout and labels: `docs/AGENT_PAGE_STANDARD.md`).

- **Kit files** (source of truth, copy them unchanged into each portal):
  `public/agent-ui/atlas-agent-ui.js` and `public/agent-ui/atlas-agent-ui.css`.
  No framework, no build step, no dependencies. Version in `AtlasAgentUI.version`.
- **Each portal** serves the JSON endpoints below under one base path (e.g. `/crm-agent/ui`), mapped onto
  what it already has, and one HTML page that mounts the kit:

```html
<link rel="stylesheet" href="/agent-ui/atlas-agent-ui.css">
<div id="agent"></div>
<script src="/agent-ui/atlas-agent-ui.js"></script>
<script>
  AtlasAgentUI.mount(document.getElementById("agent"), {
    base: "/crm-agent/ui",                 // the endpoints below
    csrf: "<%= csrfToken %>",               // sent as X-CSRF-Token on every non-GET (optional)
    embed: location.search.includes("embed=1"),
  });
</script>
```

Updating the kit = copy the two files again. A portal never edits them; anything portal-specific comes
from `boot`. The kit escapes every string it renders (no HTML from the server is ever inserted), so
answers use the structured fields below, not HTML.

All requests send cookies (`credentials: "same-origin"`) — the portal's normal session decides who the
person is; the endpoints enforce the portal's own permissions exactly as its current page does.
Errors: any non-2xx with `{ "error": "plain sentence" }`; the kit shows the sentence.

## Endpoints (relative to `base`)

### `GET /boot` — everything the page needs to draw itself
```jsonc
{
  "agent":  { "name": "AILA", "meaning": "ATLAS Intelligent Lead Assistant", "tagline": "Your Intelligent Companion at ATLAS",
              "portal": "ATLAS CRM", "color": "#16a34a", "avatar": "/agents/aila.svg" },
  "user":   { "name": "Prasun Pakhira", "firstName": "Prasun", "role": "Admin", "isAdmin": true },
  "status": { "state": "ready", "note": "" },                 // ready | basic (no AI key) | offline
  "usage":  { "questions": { "used": 3, "limit": 200 }, "changes": { "used": 0, "limit": 50 } },  // limit null = no limit
  "modes":  { "mode": "agent", "act": "ask", "canDo": true,   // act: ask = Ask me first, do = Just do it (only if canDo)
              "replyLang": "auto", "speechLang": "en-IN", "rate": 1,
              "languages": [{ "code": "auto", "label": "Auto (like me)" }, { "code": "en", "label": "English" }, { "code": "hi", "label": "हिन्दी" }] },
  "links":  { "settings": "/settings/aila", "connect": "/ai-agents/connect", "portalHome": "/" },   // null = hide
  "features": { "inbox": true, "automations": true, "report": true, "allUsers": true, "rebuildMemory": true, "orgMemory": true },
  "cards":   [{ "icon": "📊", "title": "Every report, one question", "text": "Leads, funnels…", "prompt": "Show today's lead funnel" }],
  "starters": ["Which leads are untouched for 24 h?"],
  "catalogue": [{ "name": "Move leads to a stage", "kind": "change", "text": "…" }],   // "What I can do"; kind: look | change
  "limits":  { "maxChars": 4000, "maxFiles": 5, "accept": ".xlsx,.xls,.csv,.txt,.md,.json,.docx,.pdf,.pptx,image/*" },
  "retentionDays": 90
}
```

### Preferences
- `PUT /prefs` `{ mode?, act?, replyLang?, speechLang?, rate? }` → `{ modes }` (stored per person on the
  server; `act: "do"` is refused unless the person's role allows it).

### Asking
- `POST /ask` — JSON `{ message, chatId?, mode, act, replyLang, report?: true }`, or `multipart/form-data`
  with the same fields plus `files[]` when files are attached. →
```jsonc
{
  "chatId": "c_123", "title": "Untouched leads",
  "answer": {
    "text": "**12 leads** are untouched…",          // light markdown: **bold**, *italic*, `code`, lists, [label](url), line breaks
    "tables": [{ "title": "Leads", "columns": ["Name", "Owner"], "rows": [["Kavya", "Neha"]], "csv": "/…/export.csv" }],
    "chips":  ["Reassign them", "Email the owners"],  // reply choices — clicking sends that text
    "links":  [{ "label": "Open in CRM", "url": "/leads?filter=…", "status": "Open" }],
    "switchToAgent": false                           // true in Chat mode when the request needs Agent mode
  },
  "proposals": [ PROPOSAL ],                          // changes waiting for this person's Confirm
  "usage": { … same as boot … }
}
```
- `POST /proposals/:id/confirm` → `{ proposal, result: { status, summary } }`
- `POST /proposals/:id/cancel` → `{ proposal }`
- `POST /feedback` `{ chatId, index, up: true|false, correction? }` → `{ ok: true }`

`PROPOSAL` is the §2d Proposal of `docs/AGENT_API_SPEC.md` (`id, title, summary, status, category,
audience, count, reversible, agentOriginated, origin, requestedBy, createdAt, expiresAt, evidence,
preview{lines,changes[{record,field,from,to}]}, url`) plus `canDecide: bool`.

### Left rail
| Endpoint | Answer |
|---|---|
| `GET /history?scope=mine\|all&kind=all\|agent\|chat&q=&user=` | `{ items: [{ id, title, kind, at, count, pinned, user? }], users?: [{ id, name }] }` |
| `GET /history/:id` | `{ id, title, kind, readOnly, messages: [{ role: "user"\|"agent", text, at, answer?, proposals? }] }` |
| `PATCH /history/:id` `{ title?, pinned? }` · `DELETE /history/:id` | `{ ok: true }` |
| `GET /waiting?status=waiting\|decided&q=` | `{ items: [PROPOSAL] }` — what this person may decide (owner/backup: the agent's own too) |
| `POST /waiting/:id/approve` · `/reject` `{ note }` | `{ proposal, result? }` — same rules as Confirm/Cancel |
| `GET /inbox?status=todo\|done\|all` | `{ items: [{ id, title, text, at, read, url? }], unread }` |
| `POST /inbox/:id/read` | `{ ok: true }` |
| `GET /missions` | `{ items: [{ id, name, prompt, schedule, scheduleText, on, mayPrepare, nextAt, lastRun: { at, status, summary }, canEdit }], templates: [{ id, name, text }], canCreate }` |
| `POST /missions` `{ name, prompt, schedule, mayPrepare }` or `{ templateId }` · `PATCH /missions/:id` · `DELETE /missions/:id` | `{ mission }` |
| `POST /missions/:id/run` · `/on` · `/off` | `{ mission, result? }` |
| `GET /automations` | `{ active, total, items: [{ id, name, on, trigger, url? }], advice: [{ title, text, prompt? }] }` |
| `GET /activity?all=0\|1&q=` | `{ tiles: { done, waiting, failed, declined }, items: [{ id, title, status, at, user?, url? }], canSeeAll }` |
| `GET /memory` | `{ me: [{ id, text }], org: [{ id, text }] \| null, data: { asOf, canRebuild } }` |
| `POST /memory` `{ text, scope: "me"\|"org" }` · `DELETE /memory/:id` · `POST /memory/rebuild` | `{ ok: true }` |

### Main
| Endpoint | Answer |
|---|---|
| `GET /noticed?refresh=0\|1` | `{ asOf, items: [{ id, severity: "high"\|"medium"\|"info", title, text, ask, fix: bool }] }` |
| `POST /noticed/:id/fix` | `{ proposal }` — the fix as a proposal (lands in Waiting for you) |
| `GET /status` | `{ status, usage }` — polled every 60 s |
| `GET /transcript/:chatId` | a PDF (or text) download — the kit only links to it |

### Voice (optional)
The kit uses the browser's speech recognition and speech synthesis. When `boot.voice = { server: true }`,
it uses `POST /voice/transcribe` (multipart: `audio` (webm/ogg blob), `lang` → `{ text }`) and
`POST /voice/speak` (`{ text, lang, rate }` → audio bytes, e.g. `audio/mpeg` or `audio/wav`) instead.

## v1.1 additions (all optional; v1.0 adapters keep working)
| Where | What |
|---|---|
| `boot.schedules` | `[{ value, text }]` — only the mission schedules this portal supports (default: hourly, daily 07:00/09:00, weekdays 09:00 (Mon–Fri), weekly mon 09:00, monthly 1 09:00). `"hourly"` means at :00. |
| `boot.limits.missionChars` | mission instruction length (default 4000) |
| `boot.notice` | `{ text, tone: "info"\|"warn"\|"error" }` — a banner under the header (maintenance, Basic mode …) |
| `POST /noticed/:id/fix` | may answer `{ proposals: [...] }` (several changes); all are shown |
| `answer.chips` | strings or `{ label, send }` |
| `boot.cards[].fill` | a card without `prompt` puts `fill` in the box instead of sending |
| proposals | the note shows from `decision.note` or top-level `note`; "Asked by" is hidden on agent-made items |
| missions | "＋ New" is hidden when `GET /missions` says `canCreate: false` |
| every request | sends `X-Requested-With: AtlasAgentUI` (a portal may require it as a CSRF check) |
| deep links | `?open=waiting\|inbox\|missions\|memory\|history\|activity\|automations\|noticed`, `?open=waiting&focus=<proposalId>` (highlights it), `?talk=1` (Talk mode), `?q=<text>` (fills the box — a link never sends by itself) |
| `mount` options | `headerActions: [{ label, onClick }]` (extra header buttons, e.g. ORIN's "Open my panel"), `ask: "<question>"` (the page sends it at once) |
| mount handle | `send, newChat, openChat, openWaiting(focusId), openInbox, openMissions, openMemory, openHistory, openActivity, openAutomations, openNoticed, listen, destroy` |
| `launcher` | `key: "a"` — Alt+A opens/closes the slide-over; Esc closes it. The embed page must allow same-origin framing (`X-Frame-Options: SAMEORIGIN` / `frame-ancestors 'self'`). |
| `launcher` handle (1.1.1) | `AtlasAgentUI.launcher(o)` returns `{ open, close, destroy }` (the same one if called again); `destroy()` removes the button, slide-over and key listener — call it on client-side navigation in single-page apps |
| embed | the welcome cards are hidden in the slide-over (starters stay) |
| What I noticed | after a conversation starts, ↻ Re-read opens it as a page |

## v1.2 — open or hide any part; the composer always on screen
- **☰** shows or hides the side panel on every screen size: a drawer on phones and in the slide-over, a column on big screens.
- Since 1.3.0 the side panel holds only History; every other section (Waiting for you, Inbox, Missions, Workflows, Activity, Memory, What I noticed, What I can do) is an item of the menu bar under the header and opens as a full page (`?open=<id>`). See AGENT_PAGE_STANDARD.md → Menu bar.
- On the welcome screen, **Hide suggestions** folds the cards and starter questions, and **▾** folds What I noticed.
- What a person opens or hides is kept in their browser per page (`localStorage` key `atlas-agent-ui:layout:<base>`).
- **Fit:** the kit sizes itself to fill the window below wherever the portal puts it, with a 12 px margin and at least 420 px, and re-fits on resize. The composer is therefore always on screen and the portal container needs no height. Options: `fit: false` (the portal sizes it), `fitBottom: <px>`. The handle has `fit()` for after the portal's own layout changes.
- The header stays on one row: long meanings and taglines shorten instead of pushing the buttons down (it wraps only below 1100 px).

## v1.8 — a movable floating button, and a header pill

- The floating launcher can be **dragged anywhere** on the screen. The spot is remembered per person on
  this device (`localStorage`, key `aui-launcher-pos:<user>:<name>` — pass `user` to keep two people on one
  machine apart), kept on screen when the window shrinks (display only; the stored spot is not rewritten),
  and a press that moves less than 4px is a click. The click that ends a drag never opens the agent.
  The slide-over opens on the side of the screen the button sits on.
- `header`: a selector or element; the launcher ALSO puts a pill (avatar + name) there. `headerBefore`: a
  selector inside it to sit before (e.g. the IN/OUT button). The pill opens the same slide-over, dropping
  down under the pill. `floating: false` keeps only the pill.
- The handle adds `toggle()` and `resetPosition()` (back to bottom-right).

## Conformance
`tests/agentUiKit.e2e.mjs` (IntelligenceOS) runs the kit against `tools/agent-ui-demo/mock-server.mjs`
— a complete in-memory implementation of this contract, also the reference for portal adapters. Each
portal adds an adapter test that calls its own endpoints and checks the shapes above.

## v1.9 — one look on every portal

- **Portal font.** The page uses the portal's own font (it inherits it). Only a page that sets no font
  (the browser's serif default) gets the system font stack.
- **Line icons.** Tabs, header buttons and composer buttons draw one set of line icons (`stroke =
  currentColor`), no emoji. Mode buttons read plain "Chat" / "Agent".
- **One row of tabs.** The menu bar never wraps; it scrolls sideways when narrow. The open tab is
  underlined in the agent's colour, its count tinted.
- **Full name is the tagline.** Under the agent's name the header prints `agent.meaning`
  (AILA — "ATLAS Intelligent Lead Assistant"); `agent.tagline` moves to the tooltip.
- **Slim pop-up.** The slide-over has no second title bar: Open full page and Close float over the
  agent's own header, which is one row (32px avatar, name + full name, a status dot, icon-only
  New chat / Re-read). The composer is tighter and its hint is one line.
- **Fix:** the v1.8 header-pill style no longer leaks onto the small On / Off and voice pills.
