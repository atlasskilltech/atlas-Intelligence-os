import "server-only";
import { randomBytes } from "node:crypto";
import { readJson, updateJson } from "../storage/jsonFile.js";
import { draftErrors, normalizeAgentConfig, validateAgentConfig } from "./agentConfig.js";
import { getTool, needsApproval } from "../catalog/toolCatalog.js";
import { RoleRequired, mayActOnRole } from "../security/roleAccess.js";
import { lookupActorId, roleForActorId } from "../users/userRepo.js";

/**
 * Agent repository — the ONLY module that reads or writes stored agents.
 * Backed by one JSON file today; swapping in MySQL later replaces this file
 * and nothing else (routes and pages only call these functions).
 *
 * Stored record = normalised agent config + metadata:
 *   { id, ownerId, ownerEmail, status, createdAt, updatedAt, createdBy, updatedBy, config }
 *
 * ownerEmail is the email of whoever created the agent, captured at creation so
 * lists can show "built by …" and filter by creator without a database lookup.
 * Agents created before v1.1 have no ownerEmail; callers resolve it from ownerId
 * via users.emailForActorId when they need it.
 */

const FILE = "agents.json";
const EMPTY = { version: 1, agents: [] };

export const STATUSES = ["draft", "active", "paused"];

/** Which status changes are allowed, by action. */
const TRANSITIONS = {
  activate: { from: ["draft", "paused"], to: "active" },
  pause: { from: ["active"], to: "paused" },
  resume: { from: ["paused"], to: "active" },
};

export class AgentNotFound extends Error {
  constructor() {
    super("Agent not found.");
    this.publicMessage = "Agent not found — it may have been deleted.";
    this.status = 404;
    this.type = "not_found";
  }
}

export class AgentInvalid extends Error {
  constructor(fields, message = "The agent has errors — fix the highlighted fields.") {
    super(message);
    this.publicMessage = message;
    this.fields = fields;
    this.status = 400;
    this.type = "validation";
  }
}

export class AgentConflict extends Error {
  constructor(message) {
    super(message);
    this.publicMessage = message;
    this.status = 409;
    this.type = "conflict";
  }
}

const newId = () => `ag_${randomBytes(6).toString("hex")}`;
export const isAgentId = (id) => typeof id === "string" && /^ag_[a-f0-9]{12}$/.test(id);

function load(data) {
  return data && Array.isArray(data.agents) ? data : { ...EMPTY, agents: [] };
}

/** Normalise + validate a client draft. Throws AgentInvalid with field messages. */
export function prepareConfig(raw) {
  const errs = draftErrors(raw);
  if (Object.keys(errs).length) throw new AgentInvalid(errs);
  const { config } = normalizeAgentConfig(raw);
  const v = validateAgentConfig(config);
  if (!v.ok) {
    const fields = {};
    for (const e of v.errors) fields[e.path.split(".")[0] || "_"] ??= e.message;
    throw new AgentInvalid(fields);
  }
  return v.value;
}

/**
 * The named approver / backup must be IntelligenceOS users. A user that is known
 * not to exist is refused, naming the field; when it cannot be checked (no
 * database, local mode) the id is kept. `lookup` is injectable for tests.
 */
export async function checkApprovers(config, lookup = lookupActorId) {
  const fields = {};
  for (const [field, label] of [["approverId", "approver"], ["backupApproverId", "backup approver"]]) {
    const id = config?.[field];
    if (!id) continue;
    const r = await lookup(id);
    if (r?.found === false) fields[field] = `The ${label} is not an IntelligenceOS user. Pick someone from the list.`;
  }
  if (Object.keys(fields).length) throw new AgentInvalid(fields, Object.values(fields)[0]);
  return config;
}

/** A summary row for lists (no instructions / full plan). */
export function summarize(rec) {
  const c = rec.config;
  return {
    id: rec.id,
    name: c.name,
    description: c.description,
    status: rec.status,
    trigger: c.trigger,
    stepCount: c.steps.length,
    tools: c.tools,
    approvals: c.permissions.toolsRequiringApproval.filter((id) => needsApproval(getTool(id))).length,
    connectors: c.connectors?.projects || [],
    approverId: c.approverId || null,
    backupApproverId: c.backupApproverId || null,
    ownerId: rec.ownerId,
    ownerEmail: rec.ownerEmail ?? null,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

const visibleTo = (actor) => (rec) => actor.role === "admin" || rec.ownerId === actor.id;

/** The role of an agent's owner: stored at creation, else looked up (older agents). */
async function ownerRoleOf(rec) {
  if (rec?.ownerRole) return rec.ownerRole;
  return roleForActorId(rec?.ownerId);
}

/**
 * Before acting on an agent this person cannot see: if it belongs to an
 * administrator (or another role), refuse with RoleRequired so the browser
 * shows the red "Access required" popup. Another person of the SAME role
 * stays "not found" (their agents are private, not a role matter).
 */
async function refuseOtherRole(actor, id, action) {
  const { agents } = load(await readJson(FILE, EMPTY));
  const rec = agents.find((a) => a.id === id);
  if (!rec || visibleTo(actor)(rec)) return;
  const role = await ownerRoleOf(rec);
  if (role && !mayActOnRole(actor, role)) throw new RoleRequired({ role, action, what: `the agent "${rec.config?.name || id}"` });
}

export async function listAgents(actor, { status } = {}) {
  const { agents } = load(await readJson(FILE, EMPTY));
  return agents
    .filter(visibleTo(actor))
    .filter((a) => !status || a.status === status)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export async function countAgents(actor) {
  const all = await listAgents(actor);
  const out = { total: all.length, draft: 0, active: 0, paused: 0 };
  for (const a of all) out[a.status] = (out[a.status] || 0) + 1;
  return out;
}

export async function getAgent(actor, id, { action = "open" } = {}) {
  if (!isAgentId(id)) throw new AgentNotFound();
  const { agents } = load(await readJson(FILE, EMPTY));
  const rec = agents.find((a) => a.id === id);
  if (rec && !visibleTo(actor)(rec)) await refuseOtherRole(actor, id, action);
  if (!rec || !visibleTo(actor)(rec)) throw new AgentNotFound();
  return rec;
}

/**
 * Create an agent. `seedKey` (system seeds only): a fixed key; when an agent
 * with that key already exists it is returned instead (checked inside the same
 * locked write, so two processes seed it once).
 */
export async function createAgent(actor, rawConfig, { activate = false, lookup, seedKey = null } = {}) {
  const config = await checkApprovers(prepareConfig(rawConfig), lookup);
  const now = new Date().toISOString();
  const rec = {
    id: newId(),
    // seedOwnerId: the administrator the SYSTEM assigned as owner (picked by role, not by a
    // person) — its emails go to the named approver/backup or the Tech mailbox, never to it.
    ...(seedKey ? { seedKey: String(seedKey).slice(0, 80), seedOwnerId: actor.id } : {}),
    ownerId: actor.id,
    ownerEmail: actor.email || null,
    ownerRole: actor.role || null,
    status: activate ? "active" : "draft",
    createdAt: now,
    updatedAt: now,
    createdBy: actor.id,
    updatedBy: actor.id,
    config,
  };
  return updateJson(FILE, EMPTY, (data) => {
    const d = load(data);
    const seeded = seedKey && d.agents.find((a) => a.seedKey === rec.seedKey);
    if (seeded) return { value: undefined, result: seeded };
    return { value: { ...d, agents: [...d.agents, rec] }, result: rec };
  });
}

/** Replace an agent's config. `expectedUpdatedAt` (optional) prevents overwriting a newer save. */
export async function updateAgent(actor, id, rawConfig, { expectedUpdatedAt, lookup } = {}) {
  if (!isAgentId(id)) throw new AgentNotFound();
  await refuseOtherRole(actor, id, "edit");
  const config = await checkApprovers(prepareConfig(rawConfig), lookup);
  return updateJson(FILE, EMPTY, (data) => {
    const d = load(data);
    const i = d.agents.findIndex((a) => a.id === id);
    if (i < 0 || !visibleTo(actor)(d.agents[i])) throw new AgentNotFound();
    const cur = d.agents[i];
    if (expectedUpdatedAt && expectedUpdatedAt !== cur.updatedAt) {
      throw new AgentConflict("This agent was changed elsewhere since you opened it. Reload to see the latest version.");
    }
    const next = { ...cur, config, updatedAt: new Date().toISOString(), updatedBy: actor.id };
    const agents = d.agents.slice();
    agents[i] = next;
    return { value: { ...d, agents }, result: next };
  });
}

export async function setAgentStatus(actor, id, action) {
  const rule = TRANSITIONS[action];
  if (!rule) throw new AgentInvalid({ action: "Unknown action." }, `Unknown action "${action}".`);
  if (!isAgentId(id)) throw new AgentNotFound();
  await refuseOtherRole(actor, id, action);
  return updateJson(FILE, EMPTY, (data) => {
    const d = load(data);
    const i = d.agents.findIndex((a) => a.id === id);
    if (i < 0 || !visibleTo(actor)(d.agents[i])) throw new AgentNotFound();
    const cur = d.agents[i];
    if (cur.status === rule.to) return { value: undefined, result: cur }; // already there — no write
    if (!rule.from.includes(cur.status)) {
      throw new AgentConflict(`Can't ${action} an agent that is ${cur.status}.`);
    }
    const next = { ...cur, status: rule.to, updatedAt: new Date().toISOString(), updatedBy: actor.id };
    const agents = d.agents.slice();
    agents[i] = next;
    return { value: { ...d, agents }, result: next };
  });
}

export async function deleteAgent(actor, id) {
  if (!isAgentId(id)) throw new AgentNotFound();
  await refuseOtherRole(actor, id, "delete");
  return updateJson(FILE, EMPTY, (data) => {
    const d = load(data);
    const rec = d.agents.find((a) => a.id === id);
    if (!rec || !visibleTo(actor)(rec)) throw new AgentNotFound();
    return { value: { ...d, agents: d.agents.filter((a) => a.id !== id) }, result: { id } };
  });
}
