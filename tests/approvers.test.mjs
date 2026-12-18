// Agent Owner Standard (hub side): a named approver (+ backup) per agent decides
// its waiting approvals, is notified once, and portal manifests carry their
// agent's owner into the Network. Offline: no database, scripted fake model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-approvers-"));
process.env.OPENAI_API_KEY = "sk-test-secret-value-123456";

const cfg = await import("../src/lib/agents/agentConfig.js");
const repo = await import("../src/lib/agents/agentRepo.js");
const engine = await import("../src/lib/engine/runner.js");
const runs = await import("../src/lib/runs/runRepo.js");
const manifest = await import("../src/lib/connectors/projects/manifest.js");
const net = await import("../src/lib/activity/agentNetwork.js");
const reg = await import("../src/lib/portals/portalAgents.js");
const { getTool } = await import("../src/lib/catalog/toolCatalog.js");
const { BUILTIN_TOOLS } = await import("../src/lib/tools/builtins.js");

const owner = { id: "u_10", name: "Olivia Owner", email: "olivia@atlas.edu", role: "user" };
const approver = { id: "u_20", name: "Arjun Approver", email: "arjun@atlas.edu", role: "user" };
const backup = { id: "u_30", name: "Bela Backup", email: "bela@atlas.edu", role: "user" };
const stranger = { id: "u_40", name: "Sam Stranger", email: "sam@atlas.edu", role: "user" };
const admin = { id: "u_50", name: "Ada Admin", email: "ada@atlas.edu", role: "admin" };

async function withApproval(fn) {
  const t = getTool("atlas_project.write");
  const was = t.approval;
  t.approval = true;
  try {
    return await fn();
  } finally {
    t.approval = was;
  }
}

const baseDraft = (over = {}) => ({
  name: "Lead Updater",
  description: "",
  instructions: "Update a lead.",
  steps: [{ title: "Update a lead", tool: "atlas_project.write" }],
  trigger: { type: "manual", schedule: null },
  ...over,
});

const executors = {
  ...BUILTIN_TOOLS,
  "atlas_project.write": {
    parameters: { type: "object", required: ["leadId"], properties: { leadId: { type: "string" } } },
    async execute() {
      return { updated: true };
    },
  },
};

function fakeModel(replies) {
  return async () => ({ text: "", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, costUsd: 0, latencyMs: 1, model: "fake", ...replies.shift() });
}
const call = (args) => ({ toolCalls: [{ id: `c_${Math.random().toString(36).slice(2, 7)}`, name: "atlas_project__write", arguments: args }] });

/** Runs an agent until it waits for approval; returns { run, notes, emails }. */
async function pausedRun(agent, by = owner) {
  const notes = [];
  const emails = [];
  const deps = { callModel: fakeModel([call({ leadId: "L1" })]), executors, notify: async (n) => notes.push(n), emailApprover: async (e) => emails.push(e) };
  const run = await engine.startRun(by, agent.id, { mode: "live" });
  await engine.executeRun(run.id, deps);
  await new Promise((r) => setImmediate(r)); // detached emails
  return { run: await runs.loadRun(run.id), notes, emails, deps };
}

// ---------------------------------------------------------------------------
test("config: approver ids are cleaned; a backup equal to the approver, or without one, is dropped", () => {
  assert.deepEqual(cfg.cleanApprovers({ approverId: "u_2", backupApproverId: "u_3" }), { approverId: "u_2", backupApproverId: "u_3" });
  assert.deepEqual(cfg.cleanApprovers({ approverId: "u_2", backupApproverId: "u_2" }), { approverId: "u_2", backupApproverId: null });
  assert.deepEqual(cfg.cleanApprovers({ backupApproverId: "u_3" }), { approverId: null, backupApproverId: null });
  assert.deepEqual(cfg.cleanApprovers({ approverId: "admin; drop", backupApproverId: 7 }), { approverId: null, backupApproverId: null });
  const { config } = cfg.normalizeAgentConfig(baseDraft({ approverId: "u_20", backupApproverId: "u_30" }));
  assert.equal(config.approverId, "u_20");
  assert.equal(config.backupApproverId, "u_30");
  assert.ok(cfg.validateAgentConfig(config).ok);
  const plain = cfg.normalizeAgentConfig(baseDraft()).config;
  assert.equal(plain.approverId, null);
  assert.ok(cfg.validateAgentConfig(plain).ok);
});

test("save: an approver who is not an IntelligenceOS user is refused, naming the field", async () => {
  const lookup = async (id) => (id === "u_99" ? { found: false } : { found: true, person: { id, name: id, email: null } });
  await assert.rejects(
    repo.createAgent(owner, baseDraft({ approverId: "u_99" }), { lookup }),
    (e) => e.status === 400 && /approver is not an IntelligenceOS user/.test(e.fields.approverId),
  );
  await assert.rejects(
    repo.createAgent(owner, baseDraft({ approverId: "u_20", backupApproverId: "u_99" }), { lookup }),
    (e) => e.status === 400 && !!e.fields.backupApproverId,
  );
  const ok = await repo.createAgent(owner, baseDraft({ approverId: "u_20", backupApproverId: "u_30" }), { lookup });
  assert.equal(repo.summarize(ok).approverId, "u_20");
  // Cannot be checked (no database) → kept.
  const kept = await repo.createAgent(owner, baseDraft({ approverId: "u_77" }), { lookup: async () => ({ found: null }) });
  assert.equal(kept.config.approverId, "u_77");
});

test("no approver: behaviour unchanged — the owner decides and is notified", () => withApproval(async () => {
  const agent = await repo.createAgent(owner, baseDraft(), { activate: true });
  const { run, notes, emails, deps } = await pausedRun(agent);
  assert.equal(run.status, "waiting_approval");
  assert.equal(run.approvers, null);
  assert.deepEqual(notes.map((n) => n.ownerId), [owner.id]);
  assert.match(notes[0].message, /waiting for your approval/);
  assert.equal(emails.length, 0);
  await assert.rejects(engine.decideApproval(stranger, run.id, { decision: "approve" }), (e) => e.status === 404); // cannot even see it
  const decided = await engine.decideApproval(owner, run.id, { decision: "approve" });
  assert.equal(decided.approvals[0].decidedBy, owner.id);
  assert.equal(decided.approvals[0].decidedRole, "owner");
  await engine.executeRun(run.id, { ...deps, callModel: fakeModel([{ text: "done" }]) });
}));

test("named approver: notified once (in-app + email); owner and others refused; approver, backup and admin may decide", () => withApproval(async () => {
  const agent = await repo.createAgent(owner, baseDraft({ approverId: approver.id, backupApproverId: backup.id }), { activate: true });

  // approver sees the waiting run in their inbox and was told
  let { run, notes, emails, deps } = await pausedRun(agent);
  assert.equal(run.status, "waiting_approval");
  assert.deepEqual(notes.map((n) => n.ownerId).sort(), [owner.id, approver.id, backup.id].sort());
  assert.match(notes.find((n) => n.ownerId === owner.id).message, /waiting for approval from/);
  assert.deepEqual(emails.map((e) => [e.approverId, e.role]), [[approver.id, "approver"], [backup.id, "backup"]]);
  assert.ok(run.pendingApproval.approversNotifiedAt);
  const inbox = await runs.listRuns(approver, { status: "waiting_approval" });
  assert.deepEqual(inbox.map((r) => r.id), [run.id]);
  assert.equal((await runs.listRuns(backup, { status: "waiting_approval" })).length, 1);
  assert.equal((await runs.listRuns(stranger, { status: "waiting_approval" })).length, 0);

  // the owner (not the approver) and a stranger are refused
  await assert.rejects(engine.decideApproval(owner, run.id, { decision: "approve" }), (e) => e.status === 403 && /this agent's approver/.test(e.publicMessage));
  await assert.rejects(engine.decideApproval(stranger, run.id, { decision: "approve" }), (e) => e.status === 404);
  let stored = await runs.loadRun(run.id);
  assert.equal(stored.status, "waiting_approval", "a refused decision changes nothing");

  // approver decides
  stored = await engine.decideApproval(approver, run.id, { decision: "reject", note: "no" });
  assert.equal(stored.approvals[0].decidedBy, approver.id);
  assert.equal(stored.approvals[0].decidedRole, "approver");
  await engine.executeRun(run.id, { ...deps, callModel: fakeModel([{ text: "skipped" }]) });

  // backup decides
  ({ run } = await pausedRun(agent));
  stored = await engine.decideApproval(backup, run.id, { decision: "approve" });
  assert.equal(stored.approvals[0].decidedRole, "backup");
  await engine.executeRun(run.id, { ...deps, callModel: fakeModel([{ text: "done" }]) });

  // an admin decides
  ({ run } = await pausedRun(agent));
  stored = await engine.decideApproval(admin, run.id, { decision: "approve" });
  assert.equal(stored.approvals[0].decidedRole, "admin");
  await engine.executeRun(run.id, { ...deps, callModel: fakeModel([{ text: "done" }]) });
}));

test("decisionRole: pure rule", () => {
  const run = { ownerId: owner.id, config: { approverId: approver.id }, approvers: { approver: { name: "Arjun Approver" }, backup: null } };
  assert.equal(engine.decisionRole(approver, run), "approver");
  assert.equal(engine.decisionRole(admin, run), "admin");
  assert.throws(() => engine.decisionRole(owner, run), (e) => e.status === 403 && /Only Arjun Approver \(this agent's approver\) or an administrator/.test(e.message));
  assert.equal(engine.decisionRole(owner, { ownerId: owner.id, config: {} }), "owner");
});

test("manifest: agent.owner / agent.backup are read, tolerated when missing or malformed", () => {
  const doc = { spec: manifest.SPEC_VERSION, project: { name: "X" }, actions: [] };
  assert.equal(manifest.parseManifest(doc).agentOwner, undefined);
  const m = manifest.parseManifest({ ...doc, agent: { owner: { name: "Priya Head", email: "Priya@ATLAS.edu" }, backup: null } });
  assert.deepEqual(m.agentOwner, { owner: { name: "Priya Head", email: "priya@atlas.edu" }, backup: null });
  for (const bad of ["x", 5, { owner: "x" }, { owner: { email: "nope" } }]) {
    assert.equal(manifest.parseManifest({ ...doc, agent: bad }).agentOwner, undefined, JSON.stringify(bad));
  }
  assert.equal(manifest.parseAgentOwner({ owner: { name: "N\nX", email: "bad" } }).owner.email, null);
});

test("network: a portal node carries the manifest's owner (or null)", () => {
  const agent = reg.PORTAL_AGENTS[0];
  const project = (agentOwner) => ({ id: "p1", enabled: true, status: "connected", manifest: { actions: [], ...(agentOwner ? { agentOwner } : {}) } });
  const withOwner = net.portalNode(agent, project({ owner: { name: "Priya Head", email: "p@x.edu" }, backup: null }), null, null, Date.now());
  assert.equal(withOwner.owner.name, "Priya Head");
  assert.equal(withOwner.backup, null);
  const without = net.portalNode(agent, project(null), null, null, Date.now());
  assert.equal(without.owner, null);
});
