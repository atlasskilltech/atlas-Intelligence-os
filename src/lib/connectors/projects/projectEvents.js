import "server-only";
import crypto from "node:crypto";
import { getAppUrl, registerSecret } from "../../config/env.js";
import { decryptSecret, encryptSecret } from "../../security/secretBox.js";
import { readJson, updateJson } from "../../storage/jsonFile.js";
import { parseBody } from "../http/parseBody.js";
import { safeFetch } from "../http/safeFetch.js";
import { addActivities, mergeStatus, slimStatus } from "../../activity/activityCore.js";
import { callAction } from "./projectConnector.js";
import { ProjectError, USER_AGENT, getProject, patchProject, projectKey } from "./projectRepo.js";
import { RoleRequired, isAdminRole } from "../../security/roleAccess.js";
import { appendEmails } from "../../emailLog/emailLogStore.js";
import { upsertProposals } from "../../approvals/approvalStore.js";

/**
 * Two-way projects (ATLAS CRM, ATLAS Career Services …).
 *
 * A project whose manifest carries `events: { register: "/connect" }` can tell
 * IntelligenceOS when its own agents change. After connecting, IntelligenceOS
 * POSTs { callbackUrl, webhookSecret, platformName } to <baseUrl><register>
 * with the project key; the project then POSTs signed events to
 *   <APP_URL>/api/connectors/projects/<id>/events
 * (x-atlas-signature: sha256=<HMAC-SHA256 of the raw body>). Those events keep
 * a MIRROR of the project's agents (`project-agents.json`) that the project page
 * shows, with Activate / Deactivate / Run buttons that go through the project's
 * own manifest actions (so the key's scopes still decide what is possible).
 *
 * Rules
 *   - One secret per project, generated here, stored encrypted (secretBox).
 *   - Every event must be signed; unsigned / wrong signature → 401 and dropped.
 *   - Replays: a delivery id seen before is ignored; an event older than
 *     MAX_AGE_MS (or from the future) is refused.
 *   - The mirror is a convenience view: "Refresh from project" rebuilds it from
 *     list_agents at any time, so a lost event is never permanent.
 */

const FILE = "project-agents.json";
const EMPTY = { projects: {} };
export const CALLBACK_PATH = (id) => `/api/connectors/projects/${encodeURIComponent(id)}/events`;
export const MAX_EVENT_BYTES = 1_000_000;
export const MAX_AGE_MS = 15 * 60_000;
const MAX_RUNS = 50;
const MAX_LOG = 50;
const MAX_DELIVERIES = 300;
const MAX_AGENTS = 500;
const OPS = { activate: "activate_agent", deactivate: "deactivate_agent", run: "run_agent" };

const now = () => new Date().toISOString();
const str = (v, n = 300) => (v == null ? "" : String(v)).slice(0, n);

// ---------------------------------------------------------------------------
// Registration (IntelligenceOS → project)
// ---------------------------------------------------------------------------

/**
 * Registers our callback with the project. Best effort: never throws for a
 * project-side problem; the outcome is stored on the project (`events`).
 * Returns the public events status.
 */
export async function registerEvents(projectId, { appUrl = getAppUrl() } = {}) {
  const p = await getProject(projectId);
  const spec = p.manifest?.events;
  if (!spec?.register) return null;
  if (!appUrl) {
    const events = { registered: false, at: now(), error: "Set APP_URL on the IntelligenceOS server so projects can reach it, then Re-check access." };
    await patchProject(projectId, { events });
    return events;
  }
  let secret = null;
  try {
    secret = p.eventsBox ? decryptSecret(p.eventsBox) : null;
  } catch {
    secret = null;
  }
  if (!secret) secret = `whsec_${crypto.randomBytes(24).toString("base64url")}`;
  registerSecret(secret);
  const callbackUrl = `${appUrl.replace(/\/+$/, "")}${CALLBACK_PATH(projectId)}`;
  // Saved BEFORE registering: a project may send its first event (ping /
  // snapshot) while our POST is still in flight, and it must verify.
  const eventsBox = encryptSecret(secret);
  await patchProject(projectId, { eventsBox });
  let error = null;
  try {
    const res = await safeFetch(`${p.baseUrl}${spec.register}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${projectKey(p)}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify({ callbackUrl, webhookSecret: secret, platformName: "ATLAS IntelligenceOS" }),
      timeoutMs: 20_000,
      maxBytes: 200_000,
    });
    if (res.status < 200 || res.status >= 300) {
      const data = parseBody(res);
      const why = typeof data?.error === "string" ? data.error : typeof data?.error?.message === "string" ? data.error.message : "";
      error = `${p.name} answered HTTP ${res.status}${why ? `: ${str(why, 200)}` : ""}.`;
    }
  } catch (err) {
    error = `Could not reach ${p.name}: ${str(err.message, 200)}`;
  }
  const prev = p.events || {};
  const events = {
    registered: !error,
    at: now(),
    callbackUrl,
    error,
    lastEventAt: prev.lastEventAt || null,
    lastEvent: prev.lastEvent || null,
  };
  await patchProject(projectId, { events });
  return events;
}

// ---------------------------------------------------------------------------
// Receiving (project → IntelligenceOS)
// ---------------------------------------------------------------------------

export class EventError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.publicMessage = message;
    this.status = status;
    this.type = status === 401 ? "unauthenticated" : status === 404 ? "not_found" : "validation";
  }
}

export function sign(secret, raw) {
  return `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

const isoOrNull = (v) => {
  const n = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : Date.parse(v == null ? "" : String(v));
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
};

/** A person as a portal reports it: { name, email } or "a@b.c" / "Name". Pure. */
export function slimPerson(v) {
  if (!v) return null;
  if (typeof v === "string") {
    const t = v.trim().slice(0, 200);
    if (!t) return null;
    return t.includes("@") ? { name: "", email: t.toLowerCase() } : { name: t.slice(0, 120), email: "" };
  }
  if (typeof v !== "object") return null;
  const p = { name: str(v.name, 120), email: str(v.email, 200).toLowerCase() };
  if (v.role) p.role = str(v.role, 40);
  return p.name || p.email ? p : null;
}

/** Optional automation details a portal may add to its Agent object (kept only when sent). */
function slimDetails(a) {
  const out = {};
  const createdAt = isoOrNull(a.createdAt ?? a.created_at);
  const updatedAt = isoOrNull(a.updatedAt ?? a.updated_at);
  const createdBy = slimPerson(a.createdBy ?? a.created_by);
  const updatedBy = slimPerson(a.updatedBy ?? a.updated_by);
  if (createdAt) out.createdAt = createdAt;
  if (updatedAt) out.updatedAt = updatedAt;
  if (createdBy) out.createdBy = createdBy;
  if (updatedBy) out.updatedBy = updatedBy;
  // Portals that predate these fields send their own names: triggers[], links.{portal}, executionCount.
  const trigger = a.trigger || (Array.isArray(a.triggers) && a.triggers.length ? `event: ${a.triggers.slice(0, 5).join(", ")}` : "");
  if (trigger) out.trigger = str(trigger, 120);
  const links = a.links && typeof a.links === "object" ? Object.values(a.links) : [];
  const url = [a.url, ...links].find((u) => typeof u === "string" && /^https?:\/\//i.test(u));
  if (url) out.url = str(url, 500);
  if (a.lastError) out.lastError = str(a.lastError, 300);
  const counts = { runCount: a.runCount ?? a.executionCount, failCount: a.failCount };
  for (const [k, v] of Object.entries(counts)) if (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v))) out[k] = Math.max(0, Math.trunc(Number(v)));
  // Anything else the portal wants an admin to see, as label → short text (bounded).
  if (a.details && typeof a.details === "object" && !Array.isArray(a.details)) {
    const d = {};
    for (const [k, v] of Object.entries(a.details).slice(0, 20)) {
      if (v == null || typeof v === "object") continue;
      d[str(k, 60)] = str(v, 300);
    }
    if (Object.keys(d).length) out.details = d;
  }
  return out;
}

/** Keeps only what the page shows about an agent (the project's own object, bounded). */
export function slimAgent(a) {
  if (!a || typeof a !== "object" || typeof a.id !== "string") return null;
  return {
    id: str(a.id, 80),
    kind: str(a.kind, 30),
    name: str(a.name, 150) || str(a.id, 80),
    description: str(a.description, 300),
    active: a.active === true,
    status: str(a.status, 30),
    source: str(a.source, 20),
    scheduleText: str(a.scheduleText, 120),
    owner: a.owner && typeof a.owner === "object"
      ? { name: str(a.owner.name, 120), email: str(a.owner.email, 200), ...(a.owner.role ? { role: str(a.owner.role, 40) } : {}) }
      : null,
    lastRunAt: str(a.lastRunAt, 40) || null,
    lastStatus: str(a.lastStatus, 30) || null,
    nextRunAt: str(a.nextRunAt, 40) || null,
    capabilities: a.capabilities && typeof a.capabilities === "object"
      ? Object.fromEntries(["activate", "deactivate", "run", "update", "delete"].map((k) => [k, !!a.capabilities[k]]))
      : {},
    ...slimDetails(a),
  };
}

const MAX_DELETED = 200;
const AGENT_CHANGES = new Set(["agent.created", "agent.updated", "agent.activated", "agent.deactivated", "agent.deleted"]);

/**
 * The automation history kept beside the mirror (pure, mutates `m`):
 *   m.meta[id]    = { firstSeenAt, createdEventAt?, createdOrigin?, lastChangeAt?, lastChange?, lastOrigin?, changes, runsSeen, failedRuns }
 *   m.deleted[id] = the agent as last known + { deletedAt, deletedVia: "event" | "snapshot" }
 * so the Automations tab can show when IntelligenceOS first saw each one, its last
 * change, and the ones a portal deleted (bounded to MAX_DELETED, newest kept).
 */
export function trackAgents(m, prevAgents, { event, at, origin = "", agent = null, run = null } = {}) {
  m.meta = { ...(m.meta || {}) };
  m.deleted = { ...(m.deleted || {}) };
  const note = (id) => (m.meta[id] = { changes: 0, runsSeen: 0, failedRuns: 0, ...(m.meta[id] || { firstSeenAt: at }) });
  if (event === "agents.snapshot" || event === "pull") {
    for (const [id, old] of Object.entries(prevAgents || {})) {
      if (!m.agents[id]) m.deleted[id] = { ...old, deletedAt: at, deletedVia: "snapshot" };
    }
    for (const id of Object.keys(m.agents)) {
      note(id);
      delete m.deleted[id];
    }
  } else if (agent && AGENT_CHANGES.has(event)) {
    const x = note(agent.id);
    if (event === "agent.created") Object.assign(x, { createdEventAt: at, createdOrigin: origin || null });
    Object.assign(x, { lastChangeAt: at, lastChange: event, lastOrigin: origin || null, changes: x.changes + 1 });
    if (event === "agent.deleted") m.deleted[agent.id] = { ...(prevAgents?.[agent.id] || agent), deletedAt: at, deletedVia: "event" };
    else delete m.deleted[agent.id];
  } else if (agent && event === "agent.run.completed") {
    const x = note(agent.id);
    x.runsSeen += 1;
    if (run && /fail|error/i.test(String(run.status || ""))) x.failedRuns += 1;
    delete m.deleted[agent.id];
  }
  const del = Object.entries(m.deleted).sort((a, b) => String(b[1].deletedAt).localeCompare(String(a[1].deletedAt)));
  m.deleted = Object.fromEntries(del.slice(0, MAX_DELETED));
  for (const id of Object.keys(m.meta)) if (!m.agents[id] && !m.deleted[id]) delete m.meta[id];
  return m;
}

/**
 * Applies one event to a project's mirror (pure — exported for tests).
 * Returns the new mirror.
 */
export function applyEvent(mirror, payload, { baseUrl = null } = {}) {
  const m = {
    ...(mirror?.activity ? { activity: [...mirror.activity] } : {}),
    ...(mirror?.status ? { status: mirror.status } : {}),
    ...(mirror?.today ? { today: mirror.today } : {}),
    ...(mirror?.pull ? { pull: mirror.pull } : {}),
    agents: { ...(mirror?.agents || {}) },
    runs: [...(mirror?.runs || [])],
    log: [...(mirror?.log || [])],
    deliveries: [...(mirror?.deliveries || [])],
    ...(mirror?.meta ? { meta: mirror.meta } : {}),
    ...(mirror?.deleted ? { deleted: mirror.deleted } : {}),
    policy: mirror?.policy ?? null,
    lastEventAt: mirror?.lastEventAt || null,
    syncedAt: mirror?.syncedAt || null,
  };
  const prevAgents = mirror?.agents || {};
  const event = str(payload.event, 60);
  const data = payload.data && typeof payload.data === "object" ? payload.data : {};
  const agent = slimAgent(data.agent);
  switch (event) {
    case "agent.created":
    case "agent.updated":
    case "agent.activated":
    case "agent.deactivated":
      if (agent) m.agents[agent.id] = agent;
      break;
    case "agent.deleted":
      if (agent) delete m.agents[agent.id];
      break;
    case "agents.snapshot":
      if (Array.isArray(data.agents)) {
        m.agents = {};
        for (const a of data.agents.slice(0, MAX_AGENTS)) {
          const s = slimAgent(a);
          if (s) m.agents[s.id] = s;
        }
        m.syncedAt = str(payload.occurredAt, 40) || now();
      }
      if (data.policy && typeof data.policy === "object") m.policy = data.policy;
      break;
    case "agent.run.completed": {
      if (agent) m.agents[agent.id] = agent;
      const run = data.run && typeof data.run === "object" ? data.run : {};
      m.runs.unshift({
        at: str(payload.occurredAt, 40) || now(),
        agentId: agent?.id || "",
        agentName: agent?.name || "",
        status: str(run.status, 30),
        manual: !!run.manual,
        error: str(run.error, 300) || null,
        summary: str(run.summary || data.answer, 600),
      });
      m.runs = m.runs.slice(0, MAX_RUNS);
      break;
    }
    case "agent.activity": {
      // Live activity (docs/AGENT_ACTIVITY.md C3): a bounded ring + the portal's status, newer wins.
      const at = str(payload.occurredAt, 40) || now();
      if (data.activity) m.activity = addActivities(m.activity || [], [data.activity], { baseUrl });
      const st = slimStatus(data.status, { at, source: "push", baseUrl });
      if (st) m.status = mergeStatus(m.status || null, st);
      break;
    }
    case "email.sent":
    case "action.proposed":
    case "action.decided":
      break; // emails go to the Email Log store, proposals to the Approvals inbox (receiveEvent), not the mirror
    case "policy.updated":
      if (data.policy && typeof data.policy === "object") m.policy = data.policy;
      break;
    default:
      break; // connector.ping and anything newer: logged only
  }
  if (Object.keys(m.agents).length > MAX_AGENTS) {
    m.agents = Object.fromEntries(Object.entries(m.agents).slice(-MAX_AGENTS));
  }
  if (AGENT_CHANGES.has(event) || event === "agent.run.completed" || (event === "agents.snapshot" && Array.isArray(data.agents))) {
    trackAgents(m, prevAgents, { event, at: isoOrNull(payload.occurredAt) || now(), origin: str(payload.origin, 20), agent, run: data.run });
  }
  // Activity has its own ring; keeping it out of the change log stops it pushing agent changes out.
  if (event !== "agent.activity" && event !== "email.sent" && !event.startsWith("action.")) m.log.unshift({ at: now(), event, origin: str(payload.origin, 20), agentId: agent?.id || null, agentName: agent?.name || null });
  m.log = m.log.slice(0, MAX_LOG);
  if (payload.id) m.deliveries = [str(payload.id, 80), ...m.deliveries].slice(0, MAX_DELIVERIES);
  m.lastEventAt = now();
  return m;
}

/** The event's time in ms (occurredAt | at | timestamp | x-atlas-timestamp), or NaN. Pure. */
export function eventTime(payload, headers) {
  for (const v of [payload?.occurredAt, payload?.at, payload?.timestamp, headers?.get?.("x-atlas-timestamp")]) {
    if (v == null || v === "") continue;
    const n = typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : /^\d{9,13}$/.test(String(v)) ? Number(v) * (String(v).length <= 10 ? 1000 : 1) : Date.parse(String(v));
    if (Number.isFinite(n)) return n;
  }
  return NaN;
}

/**
 * Verifies and stores one delivery. `headers` is a Headers-like (get()).
 * Returns { accepted, duplicate?, event }. Throws EventError (401 for a bad signature).
 */
export async function receiveEvent(projectId, raw, headers, { nowMs = Date.now() } = {}) {
  if (typeof raw !== "string" || !raw) throw new EventError("Empty body.");
  if (raw.length > MAX_EVENT_BYTES) throw new EventError("Body too large.", 413);
  let p;
  try {
    p = await getProject(projectId);
  } catch {
    throw new EventError("Unknown project.", 404);
  }
  let secret = null;
  try {
    secret = p.eventsBox ? decryptSecret(p.eventsBox) : null;
  } catch {
    secret = null;
  }
  if (!secret) throw new EventError("Events are not registered for this project.", 401);
  if (!safeEqual(headers.get("x-atlas-signature"), sign(secret, raw))) throw new EventError("Bad signature.", 401);

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new EventError("Body must be JSON.");
  }
  if (!payload || typeof payload !== "object" || typeof payload.event !== "string") throw new EventError("Missing event.");
  // Portals reuse their own envelope: the time may be `occurredAt`, `at` or `timestamp`.
  const at = eventTime(payload, headers);
  if (!Number.isFinite(at) || Math.abs(nowMs - at) > MAX_AGE_MS) throw new EventError("Event is too old or its time is wrong.", 400);

  const result = await updateJson(FILE, EMPTY, async (data) => {
    const all = { ...(data?.projects || {}) };
    const cur = all[projectId] || {};
    if (payload.id && (cur.deliveries || []).includes(String(payload.id))) {
      return { value: undefined, result: { accepted: true, duplicate: true, event: payload.event } };
    }
    // Email Log rows are stored under the lock, BEFORE the delivery is marked seen:
    // a storage failure then refuses the event and the portal's retry is not lost.
    // The portal is the project this callback belongs to, never a body field.
    let emails = null;
    if (payload.event === "email.sent") emails = await appendEmails(projectId, p.name, payload.data?.emails, { nowMs });
    // Approvals inbox (§2d): same rule — stored before the delivery is marked seen.
    let proposals = null;
    if (payload.event === "action.proposed" || payload.event === "action.decided") {
      const list = Array.isArray(payload.data?.actions) ? payload.data.actions.slice(0, 200) : payload.data?.action ? [payload.data.action] : [];
      proposals = await upsertProposals(projectId, p.name, list, { receivedAt: new Date(nowMs).toISOString() });
    }
    all[projectId] = applyEvent(cur, payload, { baseUrl: p.baseUrl });
    return { value: { projects: all }, result: { accepted: true, event: payload.event, ...(emails ? { stored: emails.stored } : {}), ...(proposals ? { stored: proposals.length, _proposals: proposals } : {}) } };
  });
  // New proposals: notify the inbox's approvers and apply the autonomy policy, detached
  // (the portal never waits on us). Imported lazily: approvals.js calls back into portals.
  const fresh = result._proposals;
  delete result._proposals;
  if (fresh?.length && payload.event === "action.proposed") {
    import("../../approvals/approvals.js").then((m) => m.onProposed(projectId, fresh)).catch((err) => console.error("[approvals] after proposal:", err?.message));
  }
  if (!result.duplicate) {
    await patchProject(projectId, { events: { ...(p.events || {}), lastEventAt: now(), lastEvent: str(payload.event, 60) } }).catch(() => {});
  }
  return result;
}

// ---------------------------------------------------------------------------
// Mirror reads, pull refresh and agent controls (admin, from the project page)
// ---------------------------------------------------------------------------

export async function getMirror(projectId) {
  const data = await readJson(FILE, EMPTY);
  const m = data?.projects?.[projectId] || null;
  return {
    agents: m ? Object.values(m.agents || {}).sort((a, b) => (a.kind + a.name).localeCompare(b.kind + b.name)) : [],
    runs: m?.runs || [],
    log: m?.log || [],
    policy: m?.policy ?? null,
    lastEventAt: m?.lastEventAt || null,
    syncedAt: m?.syncedAt || null,
    activity: m?.activity || [],
    status: m?.status || null,
    today: m?.today || null,
    pull: m?.pull || null,
  };
}

/** All project mirrors (raw, for the Agent Network view). */
export async function readMirrors() {
  const data = await readJson(FILE, EMPTY);
  return data?.projects || {};
}

/**
 * Stores a pulled `<agent>_activity` answer (or a failed pull) on a project's
 * mirror. `pulled` = { at, error?, activities?, status?, today? }, already slim.
 */
export async function storePull(projectId, pulled) {
  return updateJson(FILE, EMPTY, (data) => {
    const all = { ...(data?.projects || {}) };
    const cur = { ...(all[projectId] || {}) };
    const scope = pulled.scope === "own" || pulled.scope === "org" ? pulled.scope : null;
    // A failed pull keeps the last known scope, so the warning does not flicker.
    cur.pull = { at: pulled.at, error: pulled.error ? str(pulled.error, 300) : null, scope: pulled.error ? cur.pull?.scope || null : scope };
    if (!pulled.error) {
      if (pulled.activities?.length) cur.activity = addActivities(cur.activity || [], pulled.activities, { baseUrl: pulled.baseUrl });
      if (pulled.status) cur.status = mergeStatus(cur.status || null, pulled.status);
      if (pulled.today) cur.today = { ...pulled.today, at: pulled.at };
    }
    all[projectId] = cur;
    return { value: { projects: all }, result: cur };
  });
}

const requireAdmin = (actor) => {
  if (actor?.role !== "admin") throw new ProjectError("Only administrators can manage a project's agents.", 403);
};

/** Rebuilds the mirror from the project's own list_agents action. */
export async function refreshMirror(actor, projectId) {
  requireAdmin(actor);
  const r = await callAction({ projectId, actionId: "list_agents", params: {}, userEmail: actor.email || null });
  const list = Array.isArray(r.data?.agents) ? r.data.agents : [];
  await updateJson(FILE, EMPTY, (data) => {
    const all = { ...(data?.projects || {}) };
    const cur = all[projectId] || {};
    const agents = {};
    for (const a of list.slice(0, MAX_AGENTS)) {
      const s = slimAgent(a);
      if (s) agents[s.id] = s;
    }
    const next = { ...cur, agents, syncedAt: now() };
    trackAgents(next, cur.agents || {}, { event: "pull", at: next.syncedAt });
    all[projectId] = next;
    return { value: { projects: all }, result: null };
  });
  return getMirror(projectId);
}

/**
 * Activate / deactivate / run one of the project's agents through its manifest
 * action (the key's scopes still apply). Updates the mirror with the answer.
 */
export async function agentOp(actor, projectId, agentId, op) {
  const actionId = OPS[op];
  if (!actionId) throw new ProjectError("Unknown operation.", 400);
  if (typeof agentId !== "string" || !/^[A-Za-z0-9_\-:.]{1,80}$/.test(agentId)) throw new ProjectError("Unknown agent.", 400);
  const mirrored = (await getMirror(projectId)).agents.find((a) => a.id === agentId) || null;
  const label = mirrored?.name ? `the agent "${mirrored.name}"` : "this agent";
  // Administrators run any portal agent. Anyone else only their OWN: an agent
  // of an administrator or of another person's role gets the red popup.
  if (!isAdminRole(actor?.role)) {
    const ownerEmail = String(mirrored?.owner?.email || "").toLowerCase();
    const mine = ownerEmail && ownerEmail === String(actor?.email || "").toLowerCase();
    if (!mine) throw new RoleRequired({ role: mirrored?.owner?.role || "admin", action: op, what: label });
  }
  let r;
  try {
    r = await callAction({ projectId, actionId, params: { agentId }, userEmail: actor.email || null });
  } catch (err) {
    // The portal itself refused this person (its own role rules): same popup.
    if (err?.portalRefused) {
      throw new RoleRequired({
        role: err.requiredRole || mirrored?.owner?.role || "admin",
        action: op,
        what: label,
        message: err.requiredRole ? null : `${err.portal || "The portal"} did not allow you to ${op} ${label}${err.why ? `: ${err.why}` : "."} Please request access for the required role from your administrator first.`,
      });
    }
    throw new ProjectError(err.message, 400);
  }
  const updated = slimAgent(r.data?.agent);
  if (updated) {
    await updateJson(FILE, EMPTY, (data) => {
      const all = { ...(data?.projects || {}) };
      const cur = all[projectId] || {};
      const next = { ...cur, agents: { ...(cur.agents || {}), [updated.id]: updated } };
      // Switched from IntelligenceOS: show it as the last change now (the portal's own
      // agent.* event follows and counts it), without counting it twice.
      if (op !== "run") {
        const at = now();
        const meta = { ...(cur.meta || {}) };
        meta[updated.id] = { changes: 0, runsSeen: 0, failedRuns: 0, firstSeenAt: at, ...(meta[updated.id] || {}), lastChangeAt: at, lastChange: op === "activate" ? "agent.activated" : "agent.deactivated", lastOrigin: "intos" };
        next.meta = meta;
      }
      all[projectId] = next;
      return { value: { projects: all }, result: null };
    });
  }
  return {
    agent: updated,
    warnings: Array.isArray(r.data?.warnings) ? r.data.warnings.map((w) => str(w, 300)) : [],
    answer: op === "run" ? str(r.data?.answer, 4000) : null,
    run: op === "run" && r.data?.run ? { status: str(r.data.run.status, 30), error: str(r.data.run.error, 300) || null } : null,
  };
}

/** When a project is removed: forget its mirror too. */
export async function dropMirror(projectId) {
  await updateJson(FILE, EMPTY, (data) => {
    if (!data?.projects?.[projectId]) return { value: undefined, result: null };
    const all = { ...data.projects };
    delete all[projectId];
    return { value: { projects: all }, result: null };
  });
}
