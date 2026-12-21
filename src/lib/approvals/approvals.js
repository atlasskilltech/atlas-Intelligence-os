import "server-only";
import { getAppUrl, getEmailConfig } from "../config/env.js";
import { buildEmail, sendMail } from "../connectors/email/emailConnector.js";
import { callAction } from "../connectors/projects/projectConnector.js";
import { ProjectError, getProject, listProjects } from "../connectors/projects/projectRepo.js";
import { defaultSender } from "../email/senderSettings.js";
import { decideApproval } from "../engine/runner.js";
import { portalAgentFor } from "../portals/portalAgents.js";
import { listRuns } from "../runs/runRepo.js";
import { readJson, updateJson } from "../storage/jsonFile.js";
import { applyPolicy, cleanPolicy, effectivePolicy, istDay, readUsage } from "./autonomy.js";
import { applyLearning, learningStats } from "./learning.js";
import { allProposals, getProposal, isFinal, reconcilePending, recordDecision } from "./approvalStore.js";

/**
 * Approvals inbox (docs/AGENT_API_SPEC.md §2d).
 *
 * One place for everything an agent is waiting on a person for:
 *   - each portal agent's PROPOSED changes (stored by approvalStore from the
 *     portals' signed events, or pulled with list_pending_actions), and
 *   - IntelligenceOS's own agent runs paused at an approval step.
 *
 * Deciding goes through the portal's own approve_action / reject_action, AS the
 * signed-in person (X-IntelligenceOS-User): the portal's permissions, scopes and
 * limits still decide whether that person may approve it. These actions are
 * HUMAN-ONLY (projectConnector.HUMAN_ONLY_ACTIONS): no agent can call them.
 */

const SETTINGS = "approval-settings.json";
const EMPTY_SETTINGS = { portals: {} };
const EMAIL_RE = /^[^\s@<>"(),;:]{1,64}@[^\s@<>"(),;:]{1,190}\.[^\s@<>"(),;:]{2,}$/;
const MAX_NOTIFY = 10;

const usable = (p) => p.enabled && p.status === "connected";
const has = (p, id) => (p.manifest?.actions || []).some((a) => a.id === id);
const lower = (v) => String(v || "").trim().toLowerCase();

// ---------------------------------------------------------------------------
// Settings: who is emailed when a portal agent proposes a change
// ---------------------------------------------------------------------------

export async function getApprovalSettings() {
  const d = await readJson(SETTINGS, EMPTY_SETTINGS);
  return { portals: d?.portals || {} };
}

/** Clean list of approver emails (lower-case, unique, at most MAX_NOTIFY). Pure. */
export function cleanEmails(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : String(list || "").split(/[\s,;]+/)) {
    const e = lower(raw);
    if (e && EMAIL_RE.test(e) && !out.includes(e)) out.push(e);
    if (out.length >= MAX_NOTIFY) break;
  }
  return out;
}

export function requireAdmin(actor) {
  if (actor?.role !== "admin") throw new ProjectError("Only administrators can change approval settings.", 403);
}

/** Patch one portal's approval settings (admins). `patch` keys are merged; autonomy lives under `policy`. */
export async function savePortalSettings(actor, projectId, patch) {
  requireAdmin(actor);
  await getProject(projectId);
  return updateJson(SETTINGS, EMPTY_SETTINGS, (d) => {
    const portals = { ...(d?.portals || {}) };
    const cur = { ...(portals[projectId] || {}) };
    if ("notify" in patch) cur.notify = cleanEmails(patch.notify);
    if ("policy" in patch) cur.policy = cleanPolicy(patch.policy, actor);
    cur.updatedAt = new Date().toISOString();
    cur.updatedBy = { name: actor.name || "", email: lower(actor.email) };
    portals[projectId] = cur;
    return { value: { portals }, result: cur };
  });
}

// ---------------------------------------------------------------------------
// The inbox
// ---------------------------------------------------------------------------

/** A run paused at an approval step, as an inbox row. Pure. */
export function runItem(r) {
  return {
    key: `run:${r.id}`,
    source: "intelligenceos",
    projectId: "",
    portal: "IntelligenceOS",
    id: r.id,
    kind: r.pendingApproval?.toolId || "",
    title: `${r.agentName}: ${r.pendingApproval?.toolId || "continue"}`,
    summary: "An IntelligenceOS agent run is paused until someone approves this step.",
    status: "proposed",
    category: "other",
    audience: "unknown",
    count: null,
    reversible: false,
    agentOriginated: true,
    origin: r.trigger || "",
    agentName: r.agentName,
    requestedBy: r.ownerEmail ? { name: "", email: r.ownerEmail } : null,
    createdAt: r.pendingApproval?.requestedAt || r.createdAt,
    expiresAt: null,
    evidence: "",
    preview: { lines: [], changes: [] },
    url: `/runs/${r.id}`,
    approverName: r.approverName || null,
  };
}

/** Who may SEE a portal proposal in the inbox: admins, its requester, and that portal's notify list. Pure. */
export function canSeeProposal(actor, item, settings) {
  if (actor?.role === "admin") return true;
  const me = lower(actor?.email);
  if (!me) return false;
  if (lower(item.requestedBy?.email) === me) return true;
  return (settings.portals?.[item.projectId]?.notify || []).includes(me);
}

/**
 * The inbox for one person: { items, decided, portals, counts }.
 * `items` = waiting (portal proposals + paused runs), newest first; `decided` = recent outcomes.
 */
export async function listInbox(actor, { decidedLimit = 100 } = {}) {
  const [projects, settings, proposals, runs, usage] = await Promise.all([listProjects(), getApprovalSettings(), allProposals(), listRuns(actor, { status: "waiting_approval", limit: 200 }), readUsage()]);
  const today = usage.days[istDay()] || {};
  const learned = actor?.role === "admin" ? learningStats(proposals, settings) : {};
  const names = Object.fromEntries(projects.map((p) => [p.id, p]));
  const visible = proposals.filter((x) => canSeeProposal(actor, x, settings));
  const persona = (x) => x.agentName || portalAgentFor(names[x.projectId])?.persona || "";
  const pending = visible.filter((x) => !isFinal(x.status) && x.status !== "running").map((x) => ({ ...x, source: "portal", agentName: persona(x) }));
  const running = visible.filter((x) => x.status === "running").map((x) => ({ ...x, source: "portal", agentName: persona(x) }));
  const items = [...pending, ...runs.map(runItem)].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const decided = [...running, ...visible.filter((x) => isFinal(x.status)).map((x) => ({ ...x, source: "portal", agentName: persona(x) }))]
    .sort((a, b) => String(b.updatedAt || b.receivedAt).localeCompare(String(a.updatedAt || a.receivedAt)))
    .slice(0, decidedLimit);
  const portals = projects.map((p) => ({
    id: p.id,
    name: p.name,
    persona: portalAgentFor(p)?.persona || "",
    connected: usable(p),
    supported: has(p, "list_pending_actions") && has(p, "approve_action") && has(p, "reject_action"),
    waiting: pending.filter((x) => x.projectId === p.id).length,
    notify: actor?.role === "admin" ? settings.portals?.[p.id]?.notify || [] : undefined,
    policy: effectivePolicy(settings.portals?.[p.id]?.policy),
    today: { approved: today[p.id]?.approved || 0, rejected: today[p.id]?.rejected || 0 },
    learning: actor?.role === "admin" ? learned[p.id] || [] : undefined,
  }));
  return { items, decided, portals, at: new Date().toISOString() };
}

/** Asks every connected portal that supports §2d for what is waiting now (as this person). */
export async function refreshInbox(actor) {
  const projects = (await listProjects()).filter((p) => usable(p) && has(p, "list_pending_actions"));
  const results = await Promise.allSettled(
    projects.map(async (p) => {
      const r = await callAction({ projectId: p.id, actionId: "list_pending_actions", params: {}, userEmail: actor.email || null, human: true });
      const list = Array.isArray(r.data?.actions) ? r.data.actions : [];
      return reconcilePending(p.id, p.name, list);
    }),
  );
  const refreshed = results.map((r, i) => ({
    id: projects[i].id,
    name: projects[i].name,
    ok: r.status === "fulfilled",
    count: r.status === "fulfilled" ? r.value.stored : null,
    error: r.status === "rejected" ? String(r.reason?.message || "Could not read the portal.").slice(0, 300) : null,
  }));
  return { ...(await listInbox(actor)), refreshed };
}

/** Decisions IntelligenceOS takes on its own (Autonomy policy; a change a person already declined). */
const AUTOMATIC = new Set(["policy", "learned"]);

export class DecisionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.publicMessage = message;
    this.status = status;
  }
}

/**
 * Approve or reject one inbox item as `actor` (a person, or the autonomy policy
 * acting as the person who set it up — `via: "policy"`).
 * Returns { item, result?, run? } — for a run, the caller continues it (executeRun).
 */
export async function decide(actor, key, { decision, note = "", via = "inbox" } = {}) {
  if (!["approve", "reject"].includes(decision)) throw new DecisionError("Decision must be approve or reject.");
  if (typeof key !== "string" || key.length > 250) throw new DecisionError("Unknown item.", 404);

  if (key.startsWith("run:")) {
    if (AUTOMATIC.has(via)) throw new DecisionError("Automatic decisions only apply to portal proposals.");
    const run = await decideApproval(actor, key.slice(4), { decision, note });
    return { run };
  }

  const item = await getProposal(key);
  if (!item) throw new DecisionError("That item is not in the inbox any more.", 404);
  if (!AUTOMATIC.has(via) && !canSeeProposal(actor, item, await getApprovalSettings())) throw new DecisionError("You can't decide this item.", 403);
  if (isFinal(item.status) || item.status === "running") throw new DecisionError(`This was already ${item.status === "running" ? "approved and is running" : item.status}.`, 409);
  if (!actor?.email) throw new DecisionError("Deciding needs a named person with an email address, because the portal acts as that person.", 403);

  let r;
  try {
    r = await callAction({
      projectId: item.projectId,
      actionId: decision === "approve" ? "approve_action" : "reject_action",
      params: { actionId: item.id, ...(note ? { note: String(note).slice(0, 500) } : {}) },
      userEmail: actor.email,
      human: true,
    });
  } catch (err) {
    // Already decided in the portal: bring the inbox up to date, then say so.
    if (/HTTP 409/.test(err?.message || "")) {
      await recordDecision(key, { decision, by: actor, via, note, answer: { status: "cancelled" } }).catch(() => {});
      throw new DecisionError(`${item.portal} says this is no longer waiting (decided or expired there).`, 409);
    }
    throw new DecisionError(err?.message || `${item.portal} did not take the decision.`, err?.portalRefused ? 403 : 400);
  }
  const answer = r.data?.action && typeof r.data.action === "object" ? { ...r.data.action, result: r.data.result || r.data.action.result } : r.data?.result ? { status: r.data.result.status, result: r.data.result } : null;
  const stored = await recordDecision(key, { decision, by: actor, via, note, answer });
  return { item: stored, result: r.data?.result || null };
}

/** Number of items waiting for this person (badge). */
export async function waitingCount(actor) {
  const { items } = await listInbox(actor, { decidedLimit: 0 });
  return items.length;
}

// ---------------------------------------------------------------------------
// After a portal reports new proposals (projectEvents.receiveEvent, detached)
// ---------------------------------------------------------------------------

const notified = new Set(); // keys emailed in this process (the store's flag covers restarts)

/** Emails a portal's notify list about new proposals (once each). Skips quietly without email set up. */
export async function notifyApprovers(projectId, rows, settings) {
  const to = settings.portals?.[projectId]?.notify || [];
  // Only what the agent prepared on its own: a person's own request is decided by that person, right where they asked.
  const fresh = rows.filter((x) => x.status === "proposed" && x.agentOriginated && !x.notifiedAt && !notified.has(x.key));
  if (!to.length || !fresh.length) return { sent: 0 };
  const cfg = getEmailConfig();
  if (!cfg) return { sent: 0, reason: "email not set up" };
  const base = String(getAppUrl() || "").replace(/\/+$/, "");
  const portal = fresh[0].portal;
  const agent = fresh[0].agentName || portal;
  fresh.forEach((x) => notified.add(x.key));
  const mail = buildEmail({
    subject: fresh.length === 1 ? `Approval needed: ${fresh[0].title}` : `${fresh.length} changes waiting for approval in ${portal}`,
    title: "Waiting for your approval",
    message:
      `${agent} in ${portal} has prepared ${fresh.length === 1 ? "a change" : `${fresh.length} changes`} that need a person to approve before anything is changed.\n\n` +
      fresh
        .slice(0, 10)
        .map((x) => `- **${x.title}**${x.count != null ? ` (${x.count} record${x.count === 1 ? "" : "s"})` : ""}${x.summary ? ` — ${x.summary.slice(0, 200)}` : ""}`)
        .join("\n") +
      (fresh.length > 10 ? `\n- and ${fresh.length - 10} more` : ""),
    facts: [
      ["Portal", portal],
      ["Agent", agent],
      ["Waiting", String(fresh.length)],
    ],
    cta: base ? { label: "Review in IntelligenceOS", url: `${base}/approvals${fresh.length === 1 ? `?item=${encodeURIComponent(fresh[0].key)}` : ""}` } : null,
    agentName: agent,
    from: "This is an automatic email from NEXUS, the ATLAS IntelligenceOS agent.",
    reason: `You get it because you are on the approvers list for ${portal} in IntelligenceOS → Approvals.`,
  });
  let sent = 0;
  for (const addr of to) {
    try {
      await sendMail({ cfg, to: addr, from: defaultSender(), mail });
      sent += 1;
    } catch (err) {
      console.error("[approvals] could not email", addr, err?.message);
    }
  }
  return { sent };
}

/**
 * Hook: new proposals from a portal. Repeats of a change a person already
 * declined are declined again (learning), then the autonomy policy runs;
 * whatever still waits is emailed.
 */
export async function onProposed(projectId, rows) {
  const settings = await getApprovalSettings();
  let waiting = rows;
  try {
    waiting = await applyLearning(projectId, waiting);
  } catch (err) {
    console.error("[approvals] learning:", err?.message);
  }
  try {
    waiting = await applyPolicy(projectId, waiting, settings);
  } catch (err) {
    console.error("[approvals] autonomy:", err?.message); // never lose the email because of the policy
  }
  await notifyApprovers(projectId, waiting, settings);
}

