# ATLAS portal agents

Every ATLAS portal that connects to IntelligenceOS as a two-way project has its **own AI agent**
inside that portal. The agent has a **brain** (its own scan of the portal's data, workflows and
what needs attention) and an **ask** action (it reads live data, reasons and *proposes* changes,
which a person confirms inside the portal).

The list below lives in ONE registry: `src/lib/portals/portalAgents.js`. It drives:

- the **Connect a project** presets (Connectors page, `ProjectsSection.js`),
- the persona shown on the plugin row and the project's agents card (`ProjectAgents.js`),
- the planner and Home assistant prompts (which portal owns which data, which `ask_*` /
  `*_brain` action to use),
- the tag on each connected project in tool descriptions (`describeProjects()`):
  `Project "hrms" — ATLAS HRMS [portal agent MIRA, ask via "ask_mira", brain "mira_brain"]`.

Adding a portal is one entry in the registry plus its example chips in
`src/components/agents/suggestions.js`.

## The super agent

IntelligenceOS's own assistant is **NEXUS** (Networked Executive for Unified Systems). It sits
above the eleven portal agents: it reads each portal's `*_brain`, asks the portal's own agent
through `ask_*`, and builds IntelligenceOS agents that use them (`SUPER_AGENT` in the registry).

Every agent (the eleven below and NEXUS) follows the same **etiquette** (time-of-day greeting,
Indian formats, privacy, confirm-before-change …) and keeps a **memory**; each portal exposes it
as `<agent>_memory` (e.g. `aila_memory`, `memoryAction` in the registry), and NEXUS consolidates
them into its **super memory**. The canonical reference is
[AGENT_ETIQUETTE_AND_MEMORY.md](AGENT_ETIQUETTE_AND_MEMORY.md).

## The eleven agents

| Agent | Portal | Name meaning | Connect URL (UAT) | Acts as signed-in user | Ask action | Brain action |
|---|---|---|---|---|---|---|
| **AILA** | ATLAS CRM | ATLAS Intelligent Lead Assistant | `https://uat-crm.atlasskilltech.app/api/intos/v1` | No (preset unticked) | `ask_aila` | `aila_brain` |
| **KAIRO** | ATLAS Career Services | Knowledge & AI for Internships, Recruitment & Opportunities | `https://uat-careerconnect.atlasskilltech.app/api/intos/v1` | No (preset unticked) | `ask_kairo` | `kairo_brain` |
| **VOYA** | ATLAS International | Virtual Overseas & Year-Abroad Assistant | `https://progression.atlasskilltech.app/api/intos/v1` (`NEXT_PUBLIC_ATLAS_INTERNATIONAL_AGENT_URL` overrides) | Yes | `ask_voya` | `voya_brain` |
| **NOVA** | ATLAS Dashboard | Navigating Operations, Visibility & Academics | `https://uat-dashboard.atlasskilltech.app/agent-api` | Yes | `ask_nova` | `nova_brain` |
| **MIRA** | ATLAS HRMS | My Intelligent Resource Assistant | `https://uat-hr.atlasskilltech.app/agent-api` | Yes | `ask_mira` | `mira_brain` |
| **SAGE** | ATLAS LearnX | Smart Academic Guide for Education | `https://uat-learnx.atlasskilltech.app/agent-api` (override: `NEXT_PUBLIC_ATLAS_LEARNX_AGENT_URL`) | Yes | `ask_sage` | `sage_brain` |
| **ARYA** | ATLAS Admissions | Admissions Response & Yield Assistant | `https://uat-admissions.atlasskilltech.app/agent-api` (override: `NEXT_PUBLIC_ATLAS_ADMISSIONS_AGENT_URL`) | Yes | `ask_arya` | `arya_brain` |
| **ORIN** | ATLAS Procurement | Orders, Requisitions & Inventory Navigator | `https://procurement.atlasskilltech.app/agent-api` (override: `NEXT_PUBLIC_ATLAS_PROCUREMENT_AGENT_URL`) | Yes | `ask_orin` | `orin_brain` |
| **IRIS** | ATLAS Web Insight | Insight, Reporting & Intelligence Scout | `https://webinsight.atlasskilltech.app/api/agent-api` (override: `NEXT_PUBLIC_ATLAS_WEB_INSIGHT_AGENT_URL`) | Yes | `ask_iris` | `iris_brain` |
| **LYRA** | ATLAS Research Publication | Literature & Your Research Assistant | `https://research.atlasskilltech.app/agent-api` (override: `NEXT_PUBLIC_ATLAS_RESEARCH_AGENT_URL`) | Yes | `ask_lyra` | `lyra_brain` |
| **TARA** | ATLAS TechTrack | Technology Assistant for Requests & Actions | `https://techtrack.atlasskilltech.app/agent-api` (override: `NEXT_PUBLIC_ATLAS_TECHTRACK_AGENT_URL`) | Yes | `ask_tara` | `tara_brain` |

KAIRO's and VOYA's ask action may be published as a generic `ask` / `agent_ask` on older portal
builds; the project is then matched to its agent by name, and the planner is told to accept those ids.

ORIN, IRIS and LYRA were added in Dec 2026; TARA (ATLAS TechTrack, the Software Development & IT team's tracker) later the same month. TARA raises tickets the way AILA raises CRM support tickets: from a description, deciding the details herself.

Their plugins already connected before then (ATLAS Procurement,
ATLAS Web Insight, Research Publication) are recognised by their host with no reconnect; the persona
actions appear in their manifests once each portal deploys its agent.

Name meanings are recorded in the registry (`meaning`). The `NEXT_PUBLIC_*` host overrides are read at **build time** (the Connect form runs in the
browser); set them for production. Without one, LearnX and Admissions use their UAT hosts and
International uses `https://progression.atlasskilltech.app/api/intos/v1`.

## Avatars, live activity and the Agent Network

Every agent has a persona avatar (approved art, copied byte-for-byte into `public/agents/<name>.svg`;
never redrawn), a role label and a colour, all in the registry (`avatar`, `role`, `color`;
`SUPER_AGENT` for NEXUS). `components/agents/AgentAvatar.js` draws one with a status ring
(green pulse working · amber waiting · grey idle · red unreachable · greyed not connected); it is
used on the plugin rows, the project's agents card, the super-memory and brain cards, the NEXUS
voice header and the Agent Network.

| Agent | Role | Colour | Activity action |
|---|---|---|---|
| NEXUS | Super Agent · IntelligenceOS | `#4f46e5` | (its own runs) |
| AILA | Lead Assistant · CRM | `#059669` | `aila_activity` |
| KAIRO | Placements · Career Services | `#d97706` | `kairo_activity` |
| VOYA | Global Mobility · International | `#0284c7` | `voya_activity` |
| NOVA | Insights · Dashboard | `#7e22ce` | `nova_activity` |
| MIRA | People Partner · HRMS | `#db2777` | `mira_activity` |
| SAGE | Learning Guide · LearnX | `#0f766e` | `sage_activity` |
| ARYA | Admissions Guide · Admissions | `#ea580c` | `arya_activity` |
| ORIN | Purchasing · Procurement | `#1d4ed8` | `orin_activity` |
| IRIS | Web Analyst · Web Insight | `#0891b2` | `iris_activity` |
| LYRA | Research Guide · Research Publication | `#be123c` | `lyra_activity` |
| TARA | Tech Desk · TechTrack | `#334155` | `tara_activity` |

**Activity contract** (full spec: [AGENT_ACTIVITY.md](AGENT_ACTIVITY.md)):

- **Push** — a signed §2b event `agent.activity` with `data.activity` (`{ id, kind, state, title,
  ref, count, durationMs, actorRole, startedAt, endedAt, link }`) and `data.status`
  (`{ state, workingNow, waitingConfirmations, lastActivityAt, confirmUrl? }`). IntelligenceOS keeps
  a ring of the last 200 activities per project on its mirror (deduped by id; a `done`/`failed`
  row replaces the `started` row with the same `ref`) and the newest status (push vs pull: newer
  wins). Activity events are kept out of the agent change log.
- **Pull** — a GET read action `<agent>_activity` (`since`, `limit`), answering
  `{ persona, status, today: { asks, proposals, actions, missions, failures }, recent: [...] }`.
  IntelligenceOS pulls it with the project key (and "super memory runs as" for delegated portals)
  only when the mirror is older than 60 s, single-flight per project, time-boxed; a failed pull is
  recorded and shown as **unreachable**.
- Titles never carry personal values; IntelligenceOS scrubs them again (emails, phones, 6+ digit
  numbers, PAN) and keeps only same-site https links (`confirmUrl`, `link`).

**Agent Network** (`/network`, any signed-in user): NEXUS in the centre, the eleven portal agents
around it, a dashed line that flows while an agent works, a "What's happening now" feed refreshed
every 5 s (`GET /api/network`, `lib/activity/agentNetwork.js`), and a drawer per agent with status,
waiting confirmations (link to the portal's confirm page), today's counts, recent activity, memory
freshness and Open portal. NEXUS's own activity comes from its runs. NEXUS answers "what are my
agents doing?" with the read-only tool `agents_activity` (bounded summary per agent).

## What each portal covers

| Agent | Data it owns | Key scopes to tick on the portal's key |
|---|---|---|
| AILA | Admissions leads, counsellors, follow-ups, applications, payments, campaigns | Read leads / reports; AILA ask; agents (list, activate, run) |
| KAIRO | Placements, internships, recruiters, drives, student applications, offers | Read; KAIRO ask; agents |
| VOYA | International applicants, partner universities, exchange, visa progress | Read; VOYA ask; agents |
| NOVA | Timetable, exams & invigilation, attendance, rooms, events, tickets, admissions figures | Read areas; Drafts (optional); NOVA ask & brain; agents |
| MIRA | Employees, attendance & irregularities, leave, pending approvals | Read; MIRA ask & brain; agents |
| SAGE | Courses, assignments & grading queue, learner progress, at-risk students | Read; SAGE ask & brain; agents |
| ARYA | Applications, document verification backlog, chatbot leads, admissions pipeline | Read; ARYA ask & brain; agents |
| ORIN | Purchase requests & approvals, canvassing, POs, goods receipts, vendors, inventory, spend | Read (+ Drafts / Actions optional); agents |
| IRIS | SEO & analytics, page audits, technical issues, servers & SSL, competitors, tasks, reports, invoices | Read areas (`overview.read` for the brain) |
| LYRA | Submissions, desk & peer reviews, decisions, revisions, publications, volumes | `research.read` |
| TARA | Software Development & IT work items and tickets, releases, team workload, synced portal support tickets | `read`; `ask` (Ask TARA). Keys: TechTrack → Manage → IntelligenceOS, Super Admins only |

Exact scope names are those on each portal's IntelligenceOS key screen.

## Connecting a portal, end to end

Operator checklist for all eleven, with the live health check (`npm run network:check`): [CONNECT_ALL_AGENTS.md](CONNECT_ALL_AGENTS.md).

1. **On the portal** (admin): open its IntelligenceOS Connector / Keys page, create a key with the
   read scopes, the ask/brain scopes and the agent-sync scopes. For NOVA, MIRA, SAGE, ARYA, ORIN, IRIS, LYRA and TARA keep
   **Acts as the signed-in user** on.
2. **IntelligenceOS → Connectors → Connect project**: click the portal's chip (e.g.
   *ATLAS HRMS · MIRA*). Name, URL and the *acts as the signed-in user* box are filled; fix the
   host if it differs, paste the key, **Connect**.
   IntelligenceOS fetches `GET <url>/manifest`, which lists `ask_<agent>`, `<agent>_brain`,
   `list_agents`, `activate_agent`, `deactivate_agent`, `run_agent` and the portal's own actions.
3. **Two-way sync (§2b):** IntelligenceOS calls `POST <url>/connect` with its callback URL and
   signing secret. From then on the portal sends signed webhooks when its own agents change, and
   the project page's *Agents in …* card shows them with Activate / Deactivate / Run.
4. **IntelligenceOS agents in the portal (§2c):** agents built here that use the portal are pushed
   to `<url>/intos-agents`, so the portal shows them too.
5. **Using the agent:** the planner and the Home assistant see the project tagged with its agent.
   A broad question reads `<agent>_brain` first; detail goes to `ask_<agent>` in plain language.
   Writes run as the named user, with only that user's own permissions in the portal; the answer
   lists what was changed and anything refused. In agent runs they run straight away. In the Home
   chat and voice, NEXUS can make one-off changes too (when that person has change actions): it
   reads the change back and runs it only after the person's next message agrees ("yes", "haan",
   "kar do" …), which is enforced in code (`mayChangeNow` in `src/lib/assistant/assistant.js`).
   Recurring or scheduled work still goes to the agent builder.
6. **What the project page lists:** IntelligenceOS reads what a key allows **as the admin who
   connects or re-checks it** (`fetchManifestAs`, shown as "Checked as"), because portals such as
   Web Insight list change actions only for a named person whose role may make changes. If the
   portal does not know that admin, the key-only list is shown. Each person still gets only the
   actions the portal allows them.
7. Emails must match in both apps (acting-as-user checks the owner's email on every call).

## Example chips (recipes)

| Agent | Chip | What it does |
|---|---|---|
| NOVA | Ask NOVA: what needs attention | Reads NOVA's brain and summarises today's campus issues |
| NOVA | Morning campus brief, Weekly attendance watch, … | See `docs/ATLAS_DASHBOARD_AGENTS.md` |
| MIRA | Pending approvals nudge | Weekdays 10:00 — approvals older than 2 days by approver |
| MIRA | Weekly attendance irregularities | Mondays 09:00 — last week's irregularities by department |
| SAGE | Grading queue | Weekdays 17:00 — ungraded submissions by course and faculty |
| SAGE | At-risk students | Mondays 08:30 — at-risk students by course with reasons |
| ARYA | Daily admissions brief | Daily 18:30 — applications, payments, documents, flags |
| ARYA | Document backlog watch | Weekdays 11:00 — documents waiting > 2 days by school |
| ARYA | Bot leads not pushed | Daily 19:00 — chatbot leads not yet in the CRM, with confirm link |
| AILA | Daily admission lead report, Counsellor workload report, Follow-up reminders | CRM recipes |
| ORIN | Approvals stuck in procurement | Weekdays 10:30 — PRs waiting > 3 days by stage and approver, SLA breaches |
| ORIN | POs awaiting goods receipt | Mondays 09:30 — overdue / partially received POs by vendor |
| IRIS | Weekly website health | Mondays 09:00 — search trend, issues by severity, sites down, SSL expiring |
| IRIS | Overdue web tasks | Weekdays 17:30 — overdue / due-tomorrow tasks by owner |
| LYRA | Review pipeline watch | Weekdays 11:30 — desk review, assignment, overdue reviews, decisions waiting |
| LYRA | Monthly publication summary | 1st of month 10:00 — last month's outcomes and what publishes next |

Chips live in `src/components/agents/suggestions.js`.

## Naming a portal in chat connects its plugin

When a chat message (typed or spoken) names a portal agent — AILA, KAIRO,
VOYA, NOVA, MIRA, SAGE, ARYA, ORIN, IRIS, LYRA — or its portal ("ATLAS CRM",
"HRMS", "procurement" …), IntelligenceOS recognises it
(`mentionedPortalAgents` / `projectsMentioned` in `src/lib/portals/portalAgents.js`):

- the matching connected plugin is added to the person's "Add plugins"
  selection automatically (and remembered), and the answer says which agent it
  talked to;
- NEXUS is told to answer from that portal first;
- a task in Agent mode opens the agent builder with that plugin already picked.

Agent names that are also everyday words or first names (NOVA, SAGE, IRIS,
LYRA, MIRA, ARYA) count only in capitals or Title case, and plain words such as
"research this" or "my dashboard" do not connect anything.

## Another role's agent: the red "Access required" popup

A normal user (not an administrator) who tries to open, run, change, turn
on/off or delete an agent that belongs to an administrator — or, in a portal,
to another person's role — is refused with HTTP 403 `role_required`
(`src/lib/security/roleAccess.js`). The browser shows a red "Access required"
popup naming the role to request from their administrator
(`src/components/ui/AccessDeniedDialog.js`, mounted in the app shell; it reads
every 403 `role_required` response). A portal's own refusal during a chat is
shown the same way. Administrators may act on every agent; a normal user may
run their own portal agents.
