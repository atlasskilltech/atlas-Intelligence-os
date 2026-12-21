import "server-only";
import { istTime } from "../../emailLog/emailLogStore.js";
import { portalAgentFor } from "../../portals/portalAgents.js";
import { readMirrors, refreshMirror } from "./projectEvents.js";
import { ProjectError, listProjects } from "./projectRepo.js";

/**
 * Automations (Plugins → Automations tab, admins only).
 *
 * Every connected portal keeps IntelligenceOS up to date about its own
 * automations — routines, missions, workflows — through signed events and
 * `list_agents` (projectEvents.js keeps that MIRROR). This module reads every
 * portal's mirror into one list: live, disabled, draft and deleted, with
 * who created / owns / last changed each one and when, as far as the portal
 * reports it, plus what IntelligenceOS itself saw (first seen, last change,
 * runs reported). Reads only; "Refresh all" asks every portal now.
 */

export const STATES = ["live", "disabled", "draft", "deleted"];

/** live | disabled | draft | deleted for one mirrored agent. Pure. */
export function automationState(a, { deleted = false } = {}) {
  if (deleted) return "deleted";
  if (a?.active) return "live";
  if (/draft/i.test(String(a?.status || ""))) return "draft";
  return "disabled";
}

const runsFor = (runs, id) => (runs || []).filter((r) => r.agentId === id);

/** One row of the Automations table. Pure. */
export function automationRow(project, a, m, { deleted = false } = {}) {
  const meta = m?.meta?.[a.id] || {};
  const runs = runsFor(m?.runs, a.id);
  const lastFail = runs.find((r) => /fail|error/i.test(r.status || ""));
  const changes = (m?.log || []).filter((l) => l.agentId === a.id).slice(0, 10);
  return {
    key: `${project.id}:${a.id}`,
    projectId: project.id,
    portal: project.name,
    persona: portalAgentFor(project)?.persona || "",
    id: a.id,
    name: a.name,
    kind: a.kind || "",
    description: a.description || "",
    state: automationState(a, { deleted }),
    status: a.status || "",
    source: a.source || "",
    trigger: a.trigger || "",
    scheduleText: a.scheduleText || "",
    owner: a.owner || null,
    createdBy: a.createdBy || null,
    createdAt: a.createdAt || meta.createdEventAt || null,
    createdAtSource: a.createdAt ? "portal" : meta.createdEventAt ? "event" : null,
    updatedBy: a.updatedBy || null,
    updatedAt: a.updatedAt || meta.lastChangeAt || null,
    firstSeenAt: meta.firstSeenAt || null,
    lastChange: meta.lastChange || null,
    lastChangeAt: meta.lastChangeAt || null,
    lastOrigin: meta.lastOrigin || null,
    changes: meta.changes || 0,
    lastRunAt: a.lastRunAt || null,
    lastStatus: a.lastStatus || null,
    nextRunAt: a.nextRunAt || null,
    lastError: a.lastError || lastFail?.error || null,
    runCount: Number.isFinite(a.runCount) ? a.runCount : null,
    failCount: Number.isFinite(a.failCount) ? a.failCount : null,
    runsSeen: meta.runsSeen || 0,
    failedRunsSeen: meta.failedRuns || 0,
    recentRuns: runs.slice(0, 5),
    recentChanges: changes,
    capabilities: a.capabilities || {},
    url: a.url || null,
    details: a.details || null,
    deletedAt: deleted ? a.deletedAt || null : null,
    deletedVia: deleted ? a.deletedVia || null : null,
  };
}

const rank = { live: 0, draft: 1, disabled: 2, deleted: 3 };

/** Every portal's automations + a per-portal sync summary. */
export async function listAutomations() {
  const [projects, mirrors] = await Promise.all([listProjects(), readMirrors()]);
  const rows = [];
  const portals = [];
  for (const p of projects) {
    const m = mirrors[p.id] || null;
    const agents = Object.values(m?.agents || {});
    const deleted = Object.values(m?.deleted || {});
    for (const a of agents) rows.push(automationRow(p, a, m));
    for (const a of deleted) rows.push(automationRow(p, a, m, { deleted: true }));
    const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
    for (const r of rows) if (r.projectId === p.id) counts[r.state] += 1;
    portals.push({
      id: p.id,
      name: p.name,
      persona: portalAgentFor(p)?.persona || "",
      connected: p.enabled && p.status === "connected",
      twoWay: !!p.events?.registered,
      canList: (p.manifest?.actions || []).some((x) => x.id === "list_agents"),
      // Enable / Disable go through the portal's own actions (the key's "manage agents" scope decides).
      ops: {
        activate: (p.manifest?.actions || []).some((x) => x.id === "activate_agent"),
        deactivate: (p.manifest?.actions || []).some((x) => x.id === "deactivate_agent"),
      },
      lastEventAt: m?.lastEventAt || p.events?.lastEventAt || null,
      syncedAt: m?.syncedAt || null,
      counts,
    });
  }
  rows.sort((a, b) => rank[a.state] - rank[b.state] || a.portal.localeCompare(b.portal) || a.name.localeCompare(b.name));
  return { rows, portals, at: new Date().toISOString() };
}

/** Asks every connected portal that offers list_agents for its automations now. */
export async function refreshAllAutomations(actor) {
  if (actor?.role !== "admin") throw new ProjectError("Only administrators can see every portal's automations.", 403);
  const projects = (await listProjects()).filter((p) => p.enabled && p.status === "connected" && (p.manifest?.actions || []).some((x) => x.id === "list_agents"));
  const results = await Promise.allSettled(projects.map((p) => refreshMirror(actor, p.id)));
  const refreshed = results.map((r, i) => ({
    id: projects[i].id,
    name: projects[i].name,
    ok: r.status === "fulfilled",
    count: r.status === "fulfilled" ? r.value.agents.length : null,
    error: r.status === "rejected" ? String(r.reason?.message || "Could not read the portal.").slice(0, 300) : null,
  }));
  return { ...(await listAutomations()), refreshed };
}

const person = (p) => (p ? [p.name, p.email && `<${p.email}>`].filter(Boolean).join(" ") : "");
const cell = (v) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`; // never let a spreadsheet run a cell as a formula
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const t = (iso) => (iso ? istTime(iso) : "");

export const CSV_COLUMNS = [
  "Portal", "Agent", "Automation", "Automation ID", "Kind", "State", "Portal status", "Made in", "Trigger", "Schedule",
  "Owner", "Created by", "Created (IST)", "Last updated by", "Last updated (IST)", "First seen by IntelligenceOS (IST)",
  "Last change", "Last run (IST)", "Last run status", "Next run (IST)", "Runs (portal)", "Failed runs (portal)",
  "Runs reported to IntelligenceOS", "Last error", "Deleted (IST)", "Description", "Link",
];

/** CSV (UTF-8 with BOM, CRLF) of automation rows. Pure. */
export function automationsCsv(rows) {
  const lines = [CSV_COLUMNS.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.portal, r.persona, r.name, r.id, r.kind, r.state, r.status, r.source === "intos" ? "IntelligenceOS" : "Portal", r.trigger, r.scheduleText,
        person(r.owner), person(r.createdBy), t(r.createdAt), person(r.updatedBy), t(r.updatedAt), t(r.firstSeenAt),
        r.lastChange ? `${r.lastChange} ${t(r.lastChangeAt)}` : "", t(r.lastRunAt), r.lastStatus || "", t(r.nextRunAt), r.runCount ?? "", r.failCount ?? "",
        r.runsSeen, r.lastError || "", t(r.deletedAt), r.description, r.url || "",
      ]
        .map(cell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
