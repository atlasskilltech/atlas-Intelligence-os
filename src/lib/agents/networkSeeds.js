import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { getDataDir } from "../config/env.js";
import { PORTAL_AGENTS } from "../portals/portalAgents.js";
import { firstAdminActor } from "../users/userRepo.js";
import { createAgent } from "./agentRepo.js";

/**
 * Standing NEXUS work (ATLAS Agent Autonomy Standard, Phase 5 — hub side).
 * Two agents are seeded once, ENABLED, created as the first administrator
 * (no approver set; their emails go to the approver/backup a person names on
 * them, else the Tech mailbox — never to that administrator):
 *   - "Network daily briefing" — daily 07:15 IST: every connected portal's
 *     brain + activity (read actions only), each agent's health and the
 *     cross-portal risks, emailed (named approver/backup, else Tech mailbox) and notified.
 *   - "Network watcher" — hourly: alerts only when a portal is unreachable,
 *     its daily analysis did not run, or owner items wait more than 48h.
 *
 * Idempotent by a fixed key: a claim file per key in DATA_DIR/seed-claims
 * (atomic across processes) also means an agent an admin deleted is NOT
 * re-created. The agent record carries the same `seedKey`.
 */

export const SEED_KEYS = { briefing: "nexus-network-daily-briefing", watcher: "nexus-network-watcher" };
const IST = "Asia/Kolkata";

const claimDir = () => path.resolve(getDataDir(), "seed-claims");

const actionList = (field) => PORTAL_AGENTS.map((a) => `${a.persona} (${a.portal}): ${a[field]}`).join("; ");

/**
 * The two seed configs (pure). No approver is set: the first administrator the
 * seed runs as was picked by ROLE, and a Super Admin is never put on an agent
 * email by a default (owner rule, Dec 2026). A person can name an approver /
 * backup on the agent; until then its emails go to the Tech mailbox.
 */
export function seedConfigs() {
  const approvers = {};
  const briefing = {
    name: "Network daily briefing",
    description:
      "Every morning, reads each connected portal agent's brain and activity, summarises each agent's health and the cross-portal risks, and emails the briefing to the owner.",
    instructions: [
      "You write the daily health briefing of the ATLAS Agent Network for the administrators.",
      "Use ONLY read actions (atlas_project.read). Never change data in any portal.",
      `For EVERY connected project, read its agent's brain action (${actionList("brainAction")}) and its activity action (${actionList("activityAction")}). If a portal cannot be reached, record it as unreachable and continue with the others.`,
      "For each agent report: connected? (reachable or not), when its daily analysis last ran and whether it succeeded (activity status.mission_health.lastDailyRunAt / lastDailyOk), live items waiting for a person (status.waitingConfirmations) and how many wait for the owner (status.waitingForOwner, oldest status.oldestWaitingAt), and the top 3 observations from its brain.",
      "Then list the cross-portal risks: problems that touch more than one portal, agents that are down or stuck, and backlogs that are growing.",
      "Quote only numbers that appear in the tool results. Never invent a figure.",
      "Create one report (report.create_report) with a summary, one section per agent and a 'Cross-portal risks' section, then email it to the owner (email.email_owner, includeReport: true) with a subject like 'Agent Network briefing — <date>', and notify the owner (notify.notify_owner) with a one-line summary.",
    ].join("\n"),
    steps: [
      { title: "Read every portal agent's brain", tool: "atlas_project.read", details: "For each connected project call its <agent>_brain read action. Note unreachable portals and continue.", successCriteria: "Every connected portal was read or recorded as unreachable." },
      { title: "Read every portal agent's activity", tool: "atlas_project.read", details: "For each connected project call its <agent>_activity read action for status, waiting items and mission_health.", successCriteria: "Status and mission health known per portal." },
      { title: "Analyse health and cross-portal risks", tool: null, details: "Per agent: connected?, last daily analysis run and result, waiting items, top observations. Then the cross-portal risks.", successCriteria: "Every agent summarised; risks listed." },
      { title: "Create the briefing report", tool: "report.create_report", details: "Summary, one section per agent, a Cross-portal risks section.", successCriteria: "Report saved." },
      { title: "Email the briefing to me", tool: "email.email_owner", details: "Send the report with includeReport: true and a dated subject.", successCriteria: "Email sent." },
      { title: "Notify me", tool: "notify.notify_owner", details: "One-line summary of the network's health.", successCriteria: "Notification shown." },
    ],
    trigger: { type: "schedule", schedule: { frequency: "daily", time: "07:15", timezone: IST } },
    limits: { maxSteps: 30, timeoutMinutes: 15 },
    source: { prompt: "Seeded by IntelligenceOS (Agent Autonomy Standard, standing work)." },
    ...approvers,
  };
  const watcher = {
    name: "Network watcher",
    description: "Every hour, checks every connected portal agent and alerts the owner ONLY when something needs attention.",
    instructions: [
      "You watch the ATLAS Agent Network every hour. Use ONLY read actions (atlas_project.read). Never change data.",
      `For EVERY connected project read its activity action (${actionList("activityAction")}).`,
      "Alert ONLY when at least one of these is true:",
      "1) a portal cannot be reached (the read fails);",
      "2) a portal's daily analysis did not run: status.mission_health.lastDailyRunAt is missing or older than 26 hours, or lastDailyOk is false;",
      "3) items wait for the owner longer than 48 hours: status.waitingForOwner > 0 and status.oldestWaitingAt is more than 48 hours ago.",
      "If NONE is true, do not notify and do not email: finish with the one-line summary 'All agents healthy.'",
      "If any is true, notify the owner (notify.notify_owner) and email them (email.email_owner) naming each portal and what is wrong, quoting only values from the tool results.",
    ].join("\n"),
    steps: [
      { title: "Read every portal agent's activity", tool: "atlas_project.read", details: "For each connected project call its <agent>_activity read action.", successCriteria: "Every portal read or recorded as unreachable." },
      { title: "Decide whether anything needs attention", tool: null, details: "Unreachable portal, daily analysis not run in 26h or failed, owner items waiting over 48h. Otherwise stop quietly.", successCriteria: "A clear yes/no per portal." },
      { title: "Notify me (only if needed)", tool: "notify.notify_owner", details: "Only when something needs attention.", successCriteria: "Notified only on a problem." },
      { title: "Email me (only if needed)", tool: "email.email_owner", details: "Only when something needs attention: each portal and what is wrong.", successCriteria: "Emailed only on a problem." },
    ],
    trigger: { type: "schedule", schedule: { frequency: "hourly", time: "00:20", timezone: IST } },
    limits: { maxSteps: 20, timeoutMinutes: 10 },
    source: { prompt: "Seeded by IntelligenceOS (Agent Autonomy Standard, standing work)." },
    ...approvers,
  };
  return { [SEED_KEYS.briefing]: briefing, [SEED_KEYS.watcher]: watcher };
}

async function claimSeed(key) {
  await fs.mkdir(claimDir(), { recursive: true });
  try {
    const fh = await fs.open(path.join(claimDir(), `${key}.claim`), "wx");
    await fh.writeFile(`${process.pid} ${new Date().toISOString()}\n`);
    await fh.close();
    return true;
  } catch (err) {
    if (err.code === "EEXIST") return false;
    throw err;
  }
}
const releaseSeed = (key) => fs.unlink(path.join(claimDir(), `${key}.claim`)).catch(() => {});

/**
 * Seeds the standing NEXUS agents once. Returns { seeded: [key], skipped: [{ key, reason }] }.
 * deps (tests): { admin, create }. Never throws.
 */
export async function seedNetworkAgents(deps = {}) {
  const out = { seeded: [], skipped: [] };
  try {
    const admin = deps.admin !== undefined ? deps.admin : await firstAdminActor();
    if (!admin) {
      out.skipped.push({ key: "*", reason: "no administrator yet" });
      return out;
    }
    const create = deps.create || createAgent;
    for (const [key, config] of Object.entries(seedConfigs())) {
      if (!(await claimSeed(key))) {
        out.skipped.push({ key, reason: "already seeded" });
        continue;
      }
      try {
        await create(admin, config, { activate: true, seedKey: key });
        out.seeded.push(key);
      } catch (err) {
        await releaseSeed(key); // try again on a later pass
        out.skipped.push({ key, reason: err?.publicMessage || err?.message || "could not create" });
      }
    }
  } catch (err) {
    out.skipped.push({ key: "*", reason: err?.message || "seed failed" });
  }
  return out;
}
