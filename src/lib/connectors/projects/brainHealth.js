import "server-only";
// Portal brain health — is each connected ATLAS portal's agent brain built,
// fresh and saying something, and what does that portal's Automation Advisor
// recommend? It reads two READ actions each portal advertises in its manifest:
//   …_brain              (aila_brain, voya_brain, kairo_brain)
//   …_automation_advice  (aila_automation_advice, voya_…, kairo_…)
// A portal missing an action is reported as such (an older portal build), never
// as a broken brain. Nothing here writes anything.

import { callAction } from "./projectConnector.js";
import { listProjects } from "./projectRepo.js";
import { portalAgentFor } from "../../portals/portalAgents.js";

export const STALE_HOURS = 26;
const TOP = 3;

const endsWith = (suffix) => (a) => a && typeof a.id === "string" && a.id.endsWith(suffix) && a.risk === "read";

function hoursSince(ts, now) {
  const t = ts ? new Date(ts).getTime() : NaN;
  return Number.isFinite(t) ? Math.round(((now - t) / 3600000) * 10) / 10 : null;
}

/** PURE: one portal's two answers → a health row. */
export function summarise(project, brainRes, adviceRes, { now = Date.now() } = {}) {
  const row = {
    projectId: project.id, name: project.name,
    // Resolved here from the full project (stored agent id, action ids, host), not
    // the free-text name the page sees, so a renamed plugin keeps its agent.
    agentId: portalAgentFor(project)?.id || null,
    brain: { available: !!brainRes, ok: false, builtAt: null, ageHours: null, stale: null, building: false, observations: 0, high: [], gaps: 0, error: "" },
    advice: { available: !!adviceRes, ok: false, open: 0, top: [], autoDraft: null, error: "" },
    verdict: "unknown", note: "",
  };
  if (brainRes) {
    if (brainRes.error) row.brain.error = brainRes.error;
    else {
      const d = brainRes.data || {};
      row.brain.ok = true;
      row.brain.builtAt = d.builtAt || null;
      row.brain.building = !!d.building;
      row.brain.ageHours = hoursSince(d.builtAt, now);
      row.brain.stale = typeof d.stale === "boolean" ? d.stale : row.brain.ageHours == null || row.brain.ageHours > STALE_HOURS;
      const obs = Array.isArray(d.observations) ? d.observations : [];
      row.brain.observations = obs.length;
      row.brain.high = obs.filter((o) => o && o.severity === "high").slice(0, TOP).map((o) => String(o.title || "").slice(0, 160));
      row.brain.gaps = Array.isArray(d.gaps) ? d.gaps.length : 0;
    }
  }
  if (adviceRes) {
    if (adviceRes.error) row.advice.error = adviceRes.error;
    else {
      const recs = Array.isArray(adviceRes.data?.recommendations) ? adviceRes.data.recommendations : [];
      const open = recs.filter((r) => r && r.state === "new");
      row.advice.ok = true;
      row.advice.open = open.length;
      row.advice.autoDraft = typeof adviceRes.data?.autoDraft === "boolean" ? adviceRes.data.autoDraft : null;
      row.advice.top = open.slice(0, TOP).map((r) => ({ id: String(r.id || ""), title: String(r.title || "").slice(0, 160), evidence: String(r.evidence || "").slice(0, 240) }));
    }
  }
  if (!row.brain.available) { row.verdict = "no_brain"; row.note = "This portal does not advertise a brain action — update it and re-sync."; }
  else if (row.brain.error) { row.verdict = "error"; row.note = row.brain.error; }
  else if (row.brain.building && !row.brain.builtAt) { row.verdict = "building"; row.note = "The brain is being built for the first time."; }
  else if (row.brain.stale) { row.verdict = "stale"; row.note = `The brain is ${row.brain.ageHours == null ? "missing" : `${row.brain.ageHours}h old`} — the nightly rebuild has not run (is the portal's server / worker running?).`; }
  else { row.verdict = "healthy"; row.note = `Built ${row.brain.ageHours}h ago with ${row.brain.observations} observation${row.brain.observations === 1 ? "" : "s"}.`; }
  if (row.verdict === "healthy" && row.brain.gaps) row.note += ` ${row.brain.gaps} section${row.brain.gaps === 1 ? "" : "s"} could not be read.`;
  if (!row.advice.available && row.brain.available) row.note += " No automation advice action yet — update the portal.";
  return row;
}

/** Every connected portal's brain health. `deps` lets tests inject the I/O. */
export async function brainHealth({ userEmail = null, now = Date.now(), deps = {} } = {}) {
  const list = deps.listProjects || listProjects;
  const call = deps.callAction || callAction;
  const rows = [];
  for (const p of await list()) {
    if (!p || !p.enabled || p.status !== "connected") continue;
    const actions = (p.manifest && Array.isArray(p.manifest.actions)) ? p.manifest.actions : [];
    const brainAct = actions.find(endsWith("_brain"));
    const adviceAct = actions.find(endsWith("_automation_advice"));
    if (!brainAct && !adviceAct) continue; // not an agent portal
    const ask = async (a) => {
      if (!a) return null;
      try { return { data: (await call({ projectId: p.id, actionId: a.id, tool: "read", params: {}, userEmail })).data }; }
      catch (err) { return { error: String(err?.message || err).slice(0, 300) }; }
    };
    const [b, adv] = await Promise.all([ask(brainAct), ask(adviceAct)]);
    rows.push(summarise(p, b, adv, { now }));
  }
  const counts = rows.reduce((m, r) => { m[r.verdict] = (m[r.verdict] || 0) + 1; return m; }, {});
  return { checkedAt: new Date(now).toISOString(), portals: rows, counts, allHealthy: rows.length > 0 && rows.every((r) => r.verdict === "healthy") };
}
