import "server-only";
import { AUTO_CATEGORIES, effectivePolicy } from "./autonomy.js";
import { allProposals, isFinal } from "./approvalStore.js";

/**
 * Learning from decisions (Approvals, phase 3), hub side.
 *
 *  1. Don't ask twice: when a portal's agent prepares, on its own, the same
 *     change (same dedupeKey) that a PERSON declined in the last
 *     REPEAT_DAYS, it is declined again automatically — as that person, with
 *     their earlier note — instead of landing in someone's inbox. A change a
 *     person asks for is never suppressed. (Portals also skip these
 *     themselves; this is the hub's safety net.)
 *
 *  2. Earn trust: per portal and kind of change, how often people approved
 *     or declined. After PROMOTE_AFTER approvals in a row of a kind the
 *     policy could allow (internal, reversible, agent-prepared), Approvals →
 *     Autonomy suggests allowing it automatically. Only a suggestion — an
 *     administrator decides.
 */

export const REPEAT_DAYS = 14;
export const PROMOTE_AFTER = 10;
const DAY = 86_400_000;
const PEOPLE = new Set(["inbox", "email", "portal"]);

/** A person (not a policy) decided it. Pure. */
const byPerson = (x) => x.decision && PEOPLE.has(x.decision.via || "inbox");

/** The earlier person-rejection of the same change, or null. Pure. */
export function findRepeat(row, proposals, now = Date.now()) {
  if (!row?.agentOriginated || !row.dedupeKey || row.status !== "proposed") return null;
  let best = null;
  for (const x of proposals) {
    if (x.key === row.key || x.projectId !== row.projectId || x.dedupeKey !== row.dedupeKey) continue;
    if (!byPerson(x) || x.decision.decision !== "reject" || !x.decision.by?.email) continue;
    const at = Date.parse(x.decision.at);
    if (!(now - at <= REPEAT_DAYS * DAY)) continue;
    if (!best || at > Date.parse(best.decision.at)) best = x;
  }
  return best;
}

const fmtDay = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** The note sent with an automatic re-decline. Pure. */
export function repeatNote(prev) {
  const who = prev.decision.by.name || prev.decision.by.email;
  return `Declined automatically: ${who} declined the same change on ${fmtDay(prev.decision.at)}${prev.decision.note ? ` — “${prev.decision.note}”` : "."}`.slice(0, 500);
}

/**
 * Declines repeats of changes a person already declined (as that person).
 * Returns the rows still waiting. deps.decide injectable for tests.
 */
export async function applyLearning(projectId, rows, { decide, now = Date.now(), proposals } = {}) {
  const candidates = rows.filter((r) => r.agentOriginated && r.dedupeKey && r.status === "proposed");
  if (!candidates.length) return rows;
  const all = proposals || (await allProposals());
  const decideFn = decide || (await import("./approvals.js")).decide;
  const waiting = [];
  for (const row of rows) {
    const prev = candidates.includes(row) ? findRepeat(row, all, now) : null;
    if (!prev) {
      waiting.push(row);
      continue;
    }
    const by = prev.decision.by;
    try {
      await decideFn({ id: `learned:${by.email}`, name: by.name || by.email, email: by.email, role: "user" }, row.key, { decision: "reject", note: repeatNote(prev), via: "learned" });
    } catch (err) {
      console.error("[learning]", row.key, err?.publicMessage || err?.message);
      waiting.push(row);
    }
  }
  return waiting;
}

/**
 * Per portal and kind: how people decided. Returns
 * { [projectId]: [{ kind, title, category, approved, rejected, streak, notes, suggest }] }
 * (busiest kinds first). `settings` = approval settings (for the suggestion). Pure.
 */
export function learningStats(proposals, settings = { portals: {} }) {
  const groups = new Map();
  const decided = proposals.filter((x) => isFinal(x.status) && byPerson(x) && x.kind).sort((a, b) => String(b.decision.at).localeCompare(String(a.decision.at)));
  for (const x of decided) {
    const id = `${x.projectId}\u0000${x.kind}`;
    if (!groups.has(id)) groups.set(id, { projectId: x.projectId, kind: x.kind, title: x.title, category: x.category, approved: 0, rejected: 0, streak: 0, streakOpen: true, eligible: true, notes: [] });
    const g = groups.get(id);
    const ok = x.decision.decision === "approve";
    if (ok) g.approved += 1;
    else {
      g.rejected += 1;
      if (x.decision.note && g.notes.length < 3) g.notes.push(x.decision.note);
    }
    if (g.streakOpen) {
      if (ok) {
        g.streak += 1;
        if (!(x.agentOriginated && x.audience === "internal" && x.reversible === true)) g.eligible = false;
      } else g.streakOpen = false;
    }
  }
  const out = {};
  for (const g of groups.values()) {
    const policy = effectivePolicy(settings.portals?.[g.projectId]?.policy);
    const allowed = policy.level === "act" && policy.categories[g.category] === "auto";
    const suggest = g.streak >= PROMOTE_AFTER && g.eligible && AUTO_CATEGORIES.includes(g.category) && !allowed ? `People approved the last ${g.streak} of these. You could let the agent do them automatically.` : null;
    (out[g.projectId] ||= []).push({ kind: g.kind, title: g.title, category: g.category, approved: g.approved, rejected: g.rejected, streak: g.streak, notes: g.notes, suggest });
  }
  for (const k of Object.keys(out)) out[k] = out[k].sort((a, b) => b.approved + b.rejected - (a.approved + a.rejected)).slice(0, 8);
  return out;
}
