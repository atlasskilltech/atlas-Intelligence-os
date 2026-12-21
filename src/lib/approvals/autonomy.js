import "server-only";
import { getAppUrl, getEmailConfig } from "../config/env.js";
import { buildEmail, sendMail } from "../connectors/email/emailConnector.js";
import { defaultSender } from "../email/senderSettings.js";
import { readJson, updateJson } from "../storage/jsonFile.js";

/**
 * Autonomy (Approvals, phase 2): how much a portal's agent may do without
 * asking. Set per portal by an administrator in IntelligenceOS → Approvals →
 * Autonomy; stored in approval-settings.json under portals[id].policy.
 *
 *   observe  the agent only reports. Anything it prepares on its own is
 *            declined automatically (with a note it learns from).
 *   propose  (default) every change waits for a person.
 *   act      changes in the categories set to "auto" are approved
 *            automatically — within the limits below — and everything
 *            else still waits for a person.
 *
 * Hard guardrails, whatever the policy says. A proposal is NEVER approved
 * automatically when it:
 *   - was asked for by a person (not agentOriginated): that person decides;
 *   - reaches anyone outside staff, or the portal can't say (audience ≠ internal);
 *   - is a message, payment, stage change, delete, bulk change, settings
 *     change or "other" (NEVER_AUTO);
 *   - can't be undone (reversible ≠ true);
 *   - touches more records than maxCount, or doesn't say how many;
 *   - would go over the portal's daily cap.
 *
 * Automatic approvals go through the same decide() path as a person, AS the
 * administrator who switched autonomy on (runAs): the portal's own
 * permissions and limits still apply, and the decision is logged with
 * via: "policy". The `paused` switch stops all of it at once.
 */

export const LEVELS = ["observe", "propose", "act"];
export const AUTO_CATEGORIES = ["note", "task", "reminder", "assign", "update"];
export const NEVER_AUTO = ["message", "payment", "stage", "delete", "bulk", "config", "other"];
export const DEFAULT_MAX_COUNT = 5;
export const MAX_MAX_COUNT = 50;
export const DEFAULT_DAILY_CAP = 20;
export const MAX_DAILY_CAP = 200;
export const DIGEST_HOUR_IST = 19; // the day's summary email goes out after 7 pm IST
const USAGE = "autonomy-usage.json";
const EMPTY_USAGE = { days: {}, digests: {} };
const KEEP_DAYS = 30;
const IST_MS = 5.5 * 3600_000;

const lower = (v) => String(v || "").trim().toLowerCase();
const int = (v, d, lo, hi) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

/** IST calendar day (YYYY-MM-DD) of a time. Pure. */
export function istDay(ms = Date.now()) {
  return new Date(ms + IST_MS).toISOString().slice(0, 10);
}

/** The policy in force for a portal (defaults filled in). Pure. */
export function effectivePolicy(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const level = LEVELS.includes(p.level) ? p.level : "propose";
  const categories = {};
  for (const c of AUTO_CATEGORIES) categories[c] = p.categories?.[c] === "auto" ? "auto" : "ask";
  return {
    level,
    paused: Boolean(p.paused),
    categories,
    maxCount: int(p.maxCount, DEFAULT_MAX_COUNT, 1, MAX_MAX_COUNT),
    dailyCap: int(p.dailyCap, DEFAULT_DAILY_CAP, 0, MAX_DAILY_CAP),
    runAs: p.runAs?.email ? { name: String(p.runAs.name || "").slice(0, 120), email: lower(p.runAs.email) } : null,
    updatedAt: p.updatedAt || null,
    updatedBy: p.updatedBy || null,
  };
}

/**
 * A policy as an administrator saves it: only known keys, within limits.
 * Automatic decisions act as that administrator (runAs). Pure.
 */
export function cleanPolicy(raw, actor, now = new Date().toISOString()) {
  const p = effectivePolicy(raw);
  const email = lower(actor?.email);
  if (p.level !== "propose" && !email) {
    const e = new Error("Autonomy acts as the administrator who switches it on, so your account needs an email address.");
    e.publicMessage = e.message;
    e.status = 400;
    throw e;
  }
  return {
    level: p.level,
    paused: p.paused,
    categories: p.categories,
    maxCount: p.maxCount,
    dailyCap: p.dailyCap,
    runAs: email ? { name: String(actor?.name || "").slice(0, 120), email } : null,
    updatedAt: now,
    updatedBy: { name: String(actor?.name || "").slice(0, 120), email },
  };
}

/**
 * What the policy does with one proposal: { action: "approve" | "reject" | "ask", reason }.
 * `usedToday` = automatic approvals already made for this portal today. Pure.
 */
export function evaluate(item, rawPolicy, { usedToday = 0, now = Date.now() } = {}) {
  const policy = effectivePolicy(rawPolicy);
  const ask = (reason) => ({ action: "ask", reason });
  if (!item || item.status !== "proposed") return ask("Not waiting.");
  if (policy.paused) return ask("Autonomy is paused for this portal.");
  if (!item.agentOriginated) return ask("A person asked for this, so a person decides.");
  if (item.expiresAt && Date.parse(item.expiresAt) <= now) return ask("Expired.");
  if (policy.level === "propose") return ask("This portal's agent proposes; a person decides.");
  if (!policy.runAs) return ask("Autonomy has no administrator to act as.");
  if (policy.level === "observe") {
    return { action: "reject", reason: "This portal's agent is set to Observe in IntelligenceOS: it reports what it finds and does not change data. A person can still make this change." };
  }
  // level === "act": hard guardrails first.
  if (NEVER_AUTO.includes(item.category)) return ask(`${item.category === "other" ? "Uncategorised changes" : `"${item.category}" changes`} always need a person.`);
  if (item.audience !== "internal") return ask(item.audience === "external" ? "It reaches people outside staff." : "The portal didn't say who this reaches.");
  if (item.reversible !== true) return ask("It can't be undone.");
  if (item.count == null || !Number.isFinite(Number(item.count))) return ask("The portal didn't say how many records it changes.");
  if (Number(item.count) > policy.maxCount) return ask(`It changes ${item.count} records (the limit is ${policy.maxCount}).`);
  if (policy.categories[item.category] !== "auto") return ask(`"${item.category}" changes are set to ask.`);
  if (usedToday >= policy.dailyCap) return ask(`The daily limit of ${policy.dailyCap} automatic approvals has been reached.`);
  return { action: "approve", reason: `Allowed by the Act-within-limits policy: internal, can be undone, ${item.count} record${Number(item.count) === 1 ? "" : "s"}.` };
}

// ---------------------------------------------------------------------------
// Usage (per portal per IST day) — the daily cap and the summary email
// ---------------------------------------------------------------------------

export async function readUsage() {
  const d = await readJson(USAGE, EMPTY_USAGE);
  return { days: d?.days || {}, digests: d?.digests || {} };
}

export async function usedToday(projectId, now = Date.now()) {
  const u = await readUsage();
  return u.days[istDay(now)]?.[projectId]?.approved || 0;
}

/** Records one automatic decision. Returns false when the cap was hit meanwhile (another process). */
async function recordUse(projectId, entry, { cap, now = Date.now() }) {
  const day = istDay(now);
  return updateJson(USAGE, EMPTY_USAGE, (d) => {
    const days = { ...(d?.days || {}) };
    for (const k of Object.keys(days)) if (k < istDay(now - KEEP_DAYS * 86_400_000)) delete days[k];
    const today = { ...(days[day] || {}) };
    const cur = { approved: 0, rejected: 0, items: [], ...(today[projectId] || {}) };
    if (entry.decision === "approve" && cur.approved >= cap) return { value: d, result: false };
    if (entry.decision === "approve") cur.approved += 1;
    else cur.rejected += 1;
    cur.items = [...cur.items, { ...entry, at: new Date(now).toISOString() }].slice(-200);
    today[projectId] = cur;
    days[day] = today;
    return { value: { ...d, days }, result: true };
  });
}

// ---------------------------------------------------------------------------
// Applying the policy to new proposals (approvals.onProposed)
// ---------------------------------------------------------------------------

/**
 * Decides what the portal's policy allows, as its runAs administrator.
 * Returns the rows still waiting for a person (to be emailed).
 * deps.decide is injectable for tests (default: approvals.decide).
 */
export async function applyPolicy(projectId, rows, settings, { decide, now = Date.now() } = {}) {
  const raw = settings?.portals?.[projectId]?.policy;
  const policy = effectivePolicy(raw);
  if (!raw || policy.paused || policy.level === "propose" || !policy.runAs) return rows;
  const decideFn = decide || (await import("./approvals.js")).decide;
  const actor = { id: `policy:${policy.runAs.email}`, name: policy.runAs.name || policy.runAs.email, email: policy.runAs.email, role: "user", policy: true };
  const waiting = [];
  let used = await usedToday(projectId, now);
  for (const row of rows) {
    const verdict = evaluate(row, raw, { usedToday: used, now });
    if (verdict.action === "ask") {
      waiting.push(verdict.reason && row.status === "proposed" ? { ...row, policyNote: verdict.reason } : row);
      continue;
    }
    const entry = { key: row.key, portal: row.portal || "", title: row.title, category: row.category, count: row.count ?? null, decision: verdict.action, reason: verdict.reason };
    if (!(await recordUse(projectId, entry, { cap: policy.dailyCap, now }))) {
      waiting.push(row);
      continue;
    }
    try {
      await decideFn(actor, row.key, { decision: verdict.action, note: verdict.reason, via: "policy" });
      if (verdict.action === "approve") used += 1;
    } catch (err) {
      // The portal refused (permissions, already decided…): a person decides.
      console.error("[autonomy]", row.key, err?.publicMessage || err?.message);
      waiting.push({ ...row, policyNote: `Automatic ${verdict.action} failed: ${String(err?.publicMessage || err?.message || "").slice(0, 200)}` });
    }
  }
  return waiting;
}

// ---------------------------------------------------------------------------
// The day's summary email (scheduler housekeeping, once per portal per day)
// ---------------------------------------------------------------------------

/** Sends each portal's summary of today's automatic decisions after DIGEST_HOUR_IST. */
export async function sendDigests({ now = Date.now(), settings, send = sendMail } = {}) {
  const hourIst = new Date(now + IST_MS).getUTCHours();
  if (hourIst < DIGEST_HOUR_IST) return { sent: 0 };
  const day = istDay(now);
  const usage = await readUsage();
  const today = usage.days[day] || {};
  const s = settings || (await (await import("./approvals.js")).getApprovalSettings());
  const due = Object.keys(today).filter((pid) => !usage.digests[`${day}:${pid}`] && (today[pid].approved || today[pid].rejected));
  if (!due.length) return { sent: 0 };
  const cfg = getEmailConfig();
  // Claim first, so several processes never send twice.
  const claimed = await updateJson(USAGE, EMPTY_USAGE, (d) => {
    const digests = { ...(d?.digests || {}) };
    for (const k of Object.keys(digests)) if (k.slice(0, 10) < istDay(now - KEEP_DAYS * 86_400_000)) delete digests[k];
    const mine = due.filter((pid) => !digests[`${day}:${pid}`]);
    for (const pid of mine) digests[`${day}:${pid}`] = new Date(now).toISOString();
    return { value: { ...d, digests }, result: mine };
  });
  if (!cfg) return { sent: 0, reason: "email not set up" };
  const base = String(getAppUrl() || "").replace(/\/+$/, "");
  let sent = 0;
  for (const pid of claimed) {
    const u = today[pid];
    const policy = effectivePolicy(s.portals?.[pid]?.policy);
    const to = [...new Set([...(s.portals?.[pid]?.notify || []), policy.runAs?.email].filter(Boolean))];
    if (!to.length) continue;
    const portal = u.items.find((x) => x.portal)?.portal || pid;
    const mail = buildEmail({
      subject: `Today's automatic decisions: ${u.approved} approved, ${u.rejected} declined (${portal})`,
      title: "What the agent did on its own today",
      message:
        `Under the autonomy policy you set in IntelligenceOS, these were decided without waiting for a person:\n\n` +
        u.items
          .slice(-30)
          .map((x) => `- ${x.decision === "approve" ? "Approved" : "Declined"}: **${x.title}**${x.count != null ? ` (${x.count})` : ""}`)
          .join("\n") +
        `\n\nYou can pause autonomy for this portal at any time.`,
      facts: [
        ["Portal", portal],
        ["Approved", String(u.approved)],
        ["Declined", String(u.rejected)],
        ["Daily limit", String(policy.dailyCap)],
      ],
      cta: base ? { label: "Review in IntelligenceOS", url: `${base}/approvals?tab=decided` } : null,
      from: "This is an automatic email from NEXUS, the ATLAS IntelligenceOS agent.",
      reason: `You get it because you are an approver for ${portal} or switched on its autonomy.`,
    });
    for (const addr of to) {
      try {
        await send({ cfg, to: addr, from: defaultSender(), mail });
        sent += 1;
      } catch (err) {
        console.error("[autonomy] digest to", addr, err?.message);
      }
    }
  }
  return { sent };
}
