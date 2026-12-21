import "server-only";
import { readJson, updateJson } from "../storage/jsonFile.js";

/**
 * Approvals inbox store (docs/AGENT_API_SPEC.md §2d).
 *
 * Every connected portal reports each change its agent PROPOSES (a write that
 * waits for a person) with a signed `action.proposed` event, and the outcome
 * with `action.decided`. "Refresh" also pulls `list_pending_actions`. The rows
 * live here, one JSON file, so the inbox shows every portal's waiting items in
 * one place and the decisions taken on them (by a person, by email link, in the
 * portal itself, or by the autonomy policy).
 *
 * Bounded: every pending item is kept (up to MAX_PENDING); decided ones for
 * KEEP_DECIDED_DAYS, newest MAX_DECIDED.
 */

const FILE = "approvals.json";
const EMPTY = { items: {} };
export const MAX_PENDING = 3000;
export const MAX_DECIDED = 3000;
export const KEEP_DECIDED_DAYS = 90;
export const STATUSES = ["proposed", "running", "done", "partial", "failed", "cancelled", "expired"];
export const CATEGORIES = ["note", "task", "reminder", "assign", "update", "stage", "message", "payment", "delete", "bulk", "config", "other"];
const FINAL = new Set(["done", "partial", "failed", "cancelled", "expired"]);

const str = (v, n) => (v == null ? "" : String(v)).replace(/[\r\n\t]+/g, " ").trim().slice(0, n);
const text = (v, n) => (v == null ? "" : String(v)).trim().slice(0, n);
const iso = (v) => {
  const n = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(v == null ? "" : String(v));
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
};
const person = (v) => {
  if (!v) return null;
  if (typeof v === "string") return v.includes("@") ? { name: "", email: str(v, 200).toLowerCase() } : { name: str(v, 120), email: "" };
  if (typeof v !== "object") return null;
  const p = { name: str(v.name, 120), email: str(v.email, 200).toLowerCase() };
  return p.name || p.email ? p : null;
};
const isFinal = (s) => FINAL.has(s);
export const keyOf = (projectId, id) => `${projectId}:${id}`;

/** One proposal as a portal reports it, slimmed to what the inbox shows. Returns null for junk. Pure. */
export function slimProposal(a, { projectId, portal, receivedAt = new Date().toISOString() }) {
  if (!a || typeof a !== "object") return null;
  const id = str(a.id, 120);
  if (!/^[A-Za-z0-9_\-:.]{1,120}$/.test(id)) return null;
  const status = STATUSES.includes(a.status) ? a.status : "proposed";
  const category = CATEGORIES.includes(a.category) ? a.category : "other";
  const pv = a.preview && typeof a.preview === "object" ? a.preview : {};
  const lines = (Array.isArray(pv.lines) ? pv.lines : []).slice(0, 20).map((l) => text(l, 300)).filter(Boolean);
  const changes = (Array.isArray(pv.changes) ? pv.changes : [])
    .slice(0, 25)
    .filter((c) => c && typeof c === "object")
    .map((c) => ({ record: str(c.record, 160), field: str(c.field, 80), from: text(c.from, 200), to: text(c.to, 200) }));
  const count = Number(a.count);
  const result = a.result && typeof a.result === "object" ? { status: str(a.result.status, 30), summary: text(a.result.summary, 600), error: text(a.result.error, 300) } : null;
  return {
    key: keyOf(projectId, id),
    projectId: str(projectId, 80),
    portal: str(portal, 100),
    id,
    kind: str(a.kind, 60),
    title: str(a.title, 200) || str(a.kind, 60) || "Proposed change",
    summary: text(a.summary, 1000),
    status,
    category,
    audience: a.audience === "external" ? "external" : a.audience === "internal" ? "internal" : "unknown",
    count: Number.isFinite(count) && count >= 0 ? Math.trunc(count) : null,
    reversible: a.reversible === true,
    agentOriginated: a.agentOriginated === true,
    origin: str(a.origin, 30),
    agentName: str(a.agentName, 60),
    requestedBy: person(a.requestedBy),
    createdAt: iso(a.createdAt) || receivedAt,
    expiresAt: iso(a.expiresAt),
    evidence: text(a.evidence, 600),
    preview: { lines, changes },
    url: typeof a.url === "string" && /^https?:\/\//i.test(a.url) ? str(a.url, 500) : null,
    dedupeKey: str(a.dedupeKey, 200),
    result,
    decidedBy: person(a.decidedBy),
    decidedAt: iso(a.decidedAt),
    receivedAt,
  };
}

/** Merge a newer report of the same proposal into the stored one (pure). A final status is never undone. */
export function mergeProposal(cur, next) {
  if (!cur) return next;
  const keepFinal = isFinal(cur.status) && !isFinal(next.status);
  return {
    ...cur,
    ...next,
    status: keepFinal ? cur.status : next.status,
    decision: cur.decision || null,
    result: next.result || cur.result || null,
    createdAt: cur.createdAt || next.createdAt,
    receivedAt: cur.receivedAt,
    updatedAt: next.receivedAt,
  };
}

function prune(items, nowMs = Date.now()) {
  const all = Object.values(items);
  const pending = all.filter((x) => !isFinal(x.status));
  const cutoff = nowMs - KEEP_DECIDED_DAYS * 86_400_000;
  const decided = all
    .filter((x) => isFinal(x.status) && Date.parse(x.updatedAt || x.receivedAt) >= cutoff)
    .sort((a, b) => String(b.updatedAt || b.receivedAt).localeCompare(String(a.updatedAt || a.receivedAt)))
    .slice(0, MAX_DECIDED);
  pending.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return Object.fromEntries([...pending.slice(0, MAX_PENDING), ...decided].map((x) => [x.key, x]));
}

/** Stores proposals reported by a portal (event or pull). Returns the stored rows. */
export async function upsertProposals(projectId, portal, list, { receivedAt = new Date().toISOString() } = {}) {
  const slim = (Array.isArray(list) ? list : [list]).map((a) => slimProposal(a, { projectId, portal, receivedAt })).filter(Boolean);
  if (!slim.length) return [];
  return updateJson(FILE, EMPTY, (data) => {
    const items = { ...(data?.items || {}) };
    const out = [];
    for (const s of slim) {
      items[s.key] = mergeProposal(items[s.key], s);
      out.push(items[s.key]);
    }
    return { value: { items: prune(items) }, result: out };
  });
}

/**
 * A pull of `list_pending_actions` answers only what is STILL waiting. A stored
 * pending item of that portal missing from the answer was decided elsewhere
 * (in the portal) or expired: it is marked "resolved elsewhere", not deleted.
 */
export async function reconcilePending(projectId, portal, list, { receivedAt = new Date().toISOString() } = {}) {
  const slim = (Array.isArray(list) ? list : []).map((a) => slimProposal(a, { projectId, portal, receivedAt })).filter(Boolean);
  const live = new Set(slim.map((s) => s.key));
  return updateJson(FILE, EMPTY, (data) => {
    const items = { ...(data?.items || {}) };
    for (const s of slim) items[s.key] = mergeProposal(items[s.key], s);
    let gone = 0;
    for (const x of Object.values(items)) {
      if (x.projectId !== projectId || isFinal(x.status) || live.has(x.key)) continue;
      items[x.key] = { ...x, status: x.expiresAt && Date.parse(x.expiresAt) < Date.parse(receivedAt) ? "expired" : "cancelled", resolvedElsewhere: true, updatedAt: receivedAt };
      gone += 1;
    }
    return { value: { items: prune(items) }, result: { stored: slim.length, gone } };
  });
}

/** Records a decision taken through IntelligenceOS (person, email link or policy) and the portal's answer. */
export async function recordDecision(key, { decision, by, via, note = "", answer = null, at = new Date().toISOString() }) {
  return updateJson(FILE, EMPTY, (data) => {
    const items = { ...(data?.items || {}) };
    const cur = items[key];
    if (!cur) return { value: undefined, result: null };
    const reported = answer && typeof answer === "object" ? slimProposal({ ...answer, id: cur.id }, { projectId: cur.projectId, portal: cur.portal, receivedAt: at }) : null;
    const status = reported && reported.status !== "proposed" ? reported.status : decision === "reject" ? "cancelled" : "running";
    items[key] = {
      ...cur,
      ...(reported ? { result: reported.result || cur.result } : {}),
      status: isFinal(cur.status) ? cur.status : status,
      decision: { decision, by: person(by), via, note: text(note, 500), at },
      updatedAt: at,
    };
    return { value: { items }, result: items[key] };
  });
}

export async function getProposal(key) {
  const data = await readJson(FILE, EMPTY);
  return data?.items?.[key] || null;
}

export async function allProposals() {
  const data = await readJson(FILE, EMPTY);
  return Object.values(data?.items || {});
}

export { isFinal };
