# ATLAS portal agents: brain and autonomy architecture

One super agent (NEXUS, in IntelligenceOS) and the portal agents: Aila (CRM), VOYA (International), KAIRO (Career Services), MIRA (HRMS), SAGE (LearnX), ARYA (Admissions), NOVA (Dashboard), ORIN (Procurement), IRIS (Web Insight) and LYRA (Research Publication).

The Automation Advisor layer is built in Aila, VOYA, KAIRO, MIRA and SAGE. ARYA and NOVA follow the same pattern when their repositories are added.
This document says what each agent must have so that it reads all of its portal's data, thinks about it and acts on it safely.
Each layer below is built in every agent portal, and IntelligenceOS checks every one of them from **Plugins → Portal agent brains**.

## The six layers

| # | Layer | What it is | Where it lives (CRM / International / Career Services; HRMS `src/modules/mira/`, LearnX `services/sage/`) |
|---|---|---|---|
| 1 | **Data map** | Every collection or table, with record counts and recent activity. Read-only. | `AilaBrain.buildSchema` + `AilaDataMemory` / `agent.brain.js` / `src/agent/brain.js` |
| 2 | **Brain** | A nightly snapshot: volumes, funnel, owners' workloads, workflow inventory, and **observations** (what is wrong, the question to ask, the fix). | Built at 2am IST, on first boot, and on demand (at most once per 5 minutes). Stored in settings. |
| 3 | **Live tools** | Read tools that answer with today's numbers. The brain is context; quoted figures always come from a live tool. | Each portal's agent tool registry |
| 4 | **Actions** | Writes the agent *proposes*. A person confirms and the portal's own handlers run them, so every permission and validation still applies. | CRM `CrmAgentActions` · International agent actions · Career Services gateway |
| 5 | **Automation Advisor** | Turns brain numbers into ranked recommendations: workflows and watchers, each with the evidence behind it. Adopting one creates a **draft**. | CRM `AilaAutomationAdvisor` · International `agent.advisor.js` · Career Services `src/agent/advisor.js` |
| 6 | **Missions / watchers** | Standing prompts on a schedule. A watcher alerts only when something needs a person. | CRM `AgentMissionService` and the equivalents in the other portals |

IntelligenceOS sits on top of all the portals:

- **Plan:** read `*_brain`, then `*_automation_advice`.
- **Delegate:** send work to the portal agent through `ask_*`. In this mode the agent only proposes.
- **Confirm:** a person confirms inside the portal; the response carries `confirm_url`.
- **Monitor:** brain health on the Plugins page.

## Safety rules (the same in every portal)

1. **Reads are free; writes are proposed.** From IntelligenceOS, every write waits for a person, even with Full Access on, and even when the prompt says "yes".
2. **Nothing goes live on its own.** An adopted or auto-drafted workflow is a *draft*, and a person activates it after review. An auto-drafted watcher is created switched off.
3. **Evidence or nothing.** A recommendation carries the count it came from, and one with zero evidence is listed as "not needed yet".
4. **Never twice.** Recommendations already drafted, already live, or already covered by an active automation on the same trigger are shown in that state, not offered again.
5. **Scope follows the person.** A counsellor-level user sees the shape of the data, not the org's figures or other people's records.
6. **Snapshots are labelled.** A brain older than 26 hours reports `stale: true`, and the super agent says so.

## How an agent creates its own automations

1. The nightly brain runs and observations are written.
2. The Advisor ranks recommendations from those numbers. For example, "142 leads not opened for 24h" leads to the untouched-lead escalation workflow plus a first-response watcher.
3. If the portal's **auto-draft** setting is on (off by default), the top 3 new recommendations are drafted once per IST day, and the super admins are notified.
4. Otherwise an admin can adopt them in either of two places:
   - in the portal's Workflows panel, under "What your data calls for", in one click;
   - from IntelligenceOS: "adopt `<id>`" through `ask_*`. This is proposed first and then confirmed.
5. A person reviews the draft in the builder and activates it.

## Making it more complete: checklist per portal

- [ ] **Every domain in the brain.** Each business area has at least one count and one trend. In the CRM that means leads, applications, payments, calls, follow-ups, visits and automations. In International it covers students, applications, visas and counselling. In Career Services it covers students, companies, drives and placements.
- [ ] **Observations with a fix.** Every observation names the question to ask and the action to take. Each fix maps to an Advisor recommendation.
- [ ] **A rule for every recommendation.** A recommendation should never appear without a counted trigger. Add new rules to the Advisor, never to a prompt.
- [ ] **A taught vocabulary.** Teach the agent the portal's own words (stages, statuses, programmes) once, in its memory, so prompts map to the right fields.
- [ ] **Watchers for each risk.** First response, stalled automations, source drops, payment failures, deadline misses.
- [ ] **Health is visible.** The brain carries `builtAt`, `stale` and the gaps (sections it could not read). A non-healthy portal is investigated the same day.
- [ ] **Tests per rule.** Each Advisor rule has an offline test with a fixture brain, covering both an evidence case and a zero case.

## Running it day to day

- Every morning: open **Plugins → Portal agent brains**. Every connected portal should be Healthy.
  - **Stale** means the portal's server or worker was down at 2am. Restart it, then press Refresh brain.
- Weekly: review what the Advisor recommends, adopt what fits, and activate it after reviewing the drafts.
- Ask the super agent questions like:
  - "What should we automate across all portals?"
  - "What needs attention today in the CRM?"
  - "Adopt the first-response watcher in the CRM."
