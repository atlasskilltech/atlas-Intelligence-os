# Connect all eleven portal agents to NEXUS — step by step

This is the operator's checklist for getting every agent on the **Agent Network** page
(`/network`) green: AILA, KAIRO, VOYA, NOVA, MIRA, SAGE, ARYA, ORIN, IRIS, LYRA and TARA around NEXUS.
The design behind it is in [ATLAS_PORTAL_AGENTS.md](ATLAS_PORTAL_AGENTS.md) and
[AGENT_ACTIVITY.md](AGENT_ACTIVITY.md).

## What the ring colours mean

| On the Network page | Meaning | Usual fix |
|---|---|---|
| **IDLE** (grey) | Connected; the agent answered and is doing nothing right now | Nothing — healthy |
| **WORKING** (green pulse) | The agent is running an ask / mission / scan | Nothing — healthy |
| **WAITING · n** (amber) | n changes are waiting for a person to confirm inside the portal | Open the portal's confirm page (drawer → *Open portal*) |
| **UNREACHABLE** (red) | Connected, but the last `<agent>_activity` pull failed | Run the check below — it prints the reason |
| greyed / *not connected* | No project in Connectors belongs to this agent | Steps 1–3 |

## Before you start

- You are an **admin** in IntelligenceOS and in every portal.
- Your **email is the same** in IntelligenceOS and in each portal (delegated portals check it on every call).
- `APP_URL` is set on the IntelligenceOS server to its public https address (the portals send their
  signed webhooks there). Without it the two-way sync step fails.
- The IntelligenceOS server can reach every portal host over https (no firewall in between).

## Step 1 — Create a key on each portal

| Agent | Portal | Where to create the key | Scopes to tick | Acts as signed-in user |
|---|---|---|---|---|
| AILA | CRM | Settings → IntelligenceOS Connector → Generate API key | Read leads / reports, AILA ask, agents | **No** |
| KAIRO | Career Services | IntelligenceOS Connector / Keys | Read, KAIRO ask, agents | **No** |
| VOYA | International | IntelligenceOS Connector / Keys | Read, VOYA ask, agents | Yes |
| NOVA | Dashboard | Agent API keys | Read areas, NOVA ask & brain, agents | Yes |
| MIRA | HRMS | Agent API keys | Read, MIRA ask & brain, agents | Yes |
| SAGE | LearnX | Agent API keys | Read, `sage.ask` (needed for brain **and activity**), agents | Yes |
| ARYA | Admissions | Agent API keys | Read, ARYA ask & brain, agents | Yes |
| ORIN | Procurement | Agent API keys | Read (+ Drafts / Actions optional), agents | Yes |
| IRIS | Web Insight | Agent API keys | Read areas incl. `overview.read` | Yes |
| LYRA | Research Publication | Agent API keys | `research.read` | Yes |
| TARA | TechTrack | Manage → IntelligenceOS (Super Admin) | `read` + `ask` | Yes |

Copy each key once (`atl_…`); it is shown only at creation. Never paste a key into chat or email.

## Step 2 — Connect each project in IntelligenceOS

1. **Connectors → Connect project**.
2. Click the agent's chip (e.g. *ATLAS LearnX · SAGE*). Name, URL and *Acts as the signed-in user*
   are filled in from the registry; correct the host only if your portal lives elsewhere.
3. Paste the key → **Connect**. IntelligenceOS fetches `GET <url>/manifest`; an error here names the
   problem (wrong URL → 404, bad key → "rejected this key").
4. For delegated portals (Acts as user = Yes) set **Super memory runs as** to a portal **admin /
   staff** account. This user is also who the Network uses to pull activity — a student or other
   low-role account makes the agent show **UNREACHABLE** (the portal answers 403).

Default URLs (UAT):

| Agent | URL |
|---|---|
| AILA | `https://uat-crm.atlasskilltech.app/api/intos/v1` |
| KAIRO | `https://uat-careerconnect.atlasskilltech.app/api/intos/v1` |
| VOYA | `https://progression.atlasskilltech.app/api/intos/v1` |
| NOVA | `https://uat-dashboard.atlasskilltech.app/agent-api` |
| MIRA | `https://uat-hr.atlasskilltech.app/agent-api` |
| SAGE | `https://uat-learnx.atlasskilltech.app/agent-api` |
| ARYA | `https://uat-admissions.atlasskilltech.app/agent-api` |
| ORIN | `https://procurement.atlasskilltech.app/agent-api` |
| IRIS | `https://webinsight.atlasskilltech.app/api/agent-api` |
| LYRA | `https://research.atlasskilltech.app/agent-api` |
| TARA | `https://techtrack.atlasskilltech.app/agent-api` |

## Step 3 — Turn on two-way sync

Open each project → **Re-check access**. IntelligenceOS posts its callback URL and signing secret to
`<url>/connect`; the project page then shows *Two-way sync: registered* and the portal's own agents
appear in the *Agents in …* card. If it says *Set APP_URL*, fix the server env and re-check.

## Step 4 — Test that every agent works

### 4a. One command on the IntelligenceOS server

```bash
cd /path/to/atlas-Intelligence-os
```

```bash
npm run network:check
```

For each agent it re-fetches the manifest with the stored key, checks `ask_*`, `*_brain`,
`*_activity` (and `*_memory`) are listed, reports the two-way sync, and makes the **same activity
pull the Network page makes** — so any agent that would show UNREACHABLE fails here with its real
reason and a fix. Example:

```
[OK  ] AILA   ATLAS CRM
[FAIL] SAGE   ATLAS LearnX
         ✓ manifest — 40 actions
         ✗ activity pull — HTTP 403
         → The portal refused the "super memory runs as" user (…) for SAGE's activity. Pick a portal admin (staff) account there …
```

Check one agent: `npm run network:check -- --agent SAGE`. Machine-readable: `-- --json`.
Exit code `0` = all connected agents healthy, `1` = something failing, `2` = some not connected.
It is read-only and runs with the server's own `.env` (keys stay on the server).

### 4b. In the app

1. Open **/network** — every ring should be IDLE / WORKING / WAITING, none red or greyed.
2. Click an agent → the drawer shows status, today's counts and recent activity.
3. Ask NEXUS on Home: *"What are my agents doing?"* — it answers per agent (tool `agents_activity`).
4. Ask one detail question per agent, e.g. *"Ask SAGE which courses have the biggest grading queue"*
   — the run should call `ask_sage` and return an answer.
5. **Super memory → Rebuild** (or `npm run memory:build -- --refresh`) — each portal should report
   `ok` with collections and observations.

## Fixing UNREACHABLE

| Check output | Cause | Fix |
|---|---|---|
| `HTTP 401` | Key revoked / expired | New key on the portal → project → Update key |
| `HTTP 403` | Run-as user not staff, or `*.ask` scope missing | Set *Super memory runs as* to a portal admin; tick the scope |
| `HTTP 404` | Portal build without the activity endpoint | Deploy the portal's latest `main` |
| `HTTP 5xx` | Portal error | `pm2 logs` on the portal for `/…/activity` |
| `ENOTFOUND` / timeout / refused | DNS, firewall, portal down, SSL | Fix host / network from the IntelligenceOS server |

After any fix, open the project → **Re-check access**, then re-run `npm run network:check`.
