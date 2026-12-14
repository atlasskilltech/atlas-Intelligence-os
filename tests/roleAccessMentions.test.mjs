// Chat names a portal → its plugin connects itself; another role's agent → red popup. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-roleaccess-"));

const { mentionedPortalAgents, projectsMentioned } = await import("../src/lib/portals/portalAgents.js");
const { RoleRequired, mayActOnRole, roleLabel, roleRequiredMessage } = await import("../src/lib/security/roleAccess.js");
const { requiredRoleFrom } = await import("../src/lib/connectors/projects/projectConnector.js");
const { answerQuestion, focusMessage } = await import("../src/lib/assistant/assistant.js");
const { AgentNotFound, createAgent, deleteAgent, getAgent, setAgentStatus, updateAgent } = await import("../src/lib/agents/agentRepo.js");

const personas = (t) => mentionedPortalAgents(t).map((p) => p.persona);

test("an agent's name or its portal's name is recognised in a chat message", () => {
  assert.deepEqual(personas("aila se pucho aaj kitni leads aayi"), ["AILA"]);
  assert.deepEqual(personas("How many leads came into the CRM today?"), ["AILA"]);
  assert.deepEqual(personas("Ask MIRA who is on leave"), ["MIRA"]);
  assert.deepEqual(personas("pending POs in procurement and KAIRO placements"), ["ORIN", "KAIRO"]);
  assert.deepEqual(personas("ATLAS Dashboard room bookings"), ["NOVA"]);
  assert.deepEqual(personas("Ask Sage about the grading queue"), ["SAGE"]);
});

test("everyday words do not pull a portal into the chat", () => {
  assert.deepEqual(personas("give me some sage advice"), []);
  assert.deepEqual(personas("research this topic for me"), []);
  assert.deepEqual(personas("show my dashboard"), []);
  assert.deepEqual(personas("what is the weather"), []);
});

test("only connected, usable plugins are added", () => {
  const projects = [
    { id: "p1", name: "ATLAS CRM", usable: true, portalAgentId: "crm" },
    { id: "p2", name: "International", usable: true, baseUrl: "https://progression.atlasskilltech.app/api/intos/v1" },
    { id: "p3", name: "ATLAS HRMS", usable: false, portalAgentId: "hrms" },
  ];
  const found = projectsMentioned("ask AILA, VOYA and MIRA", projects);
  assert.deepEqual(found.map((p) => [p.id, p.persona]), [["p1", "AILA"], ["p2", "VOYA"]]);
  assert.deepEqual(projectsMentioned("ask LYRA", projects), []);
});

test("role refusal: message, label and 403 role_required", () => {
  assert.equal(roleLabel("admin"), "Administrator");
  assert.equal(roleLabel("team_leader"), "Team Leader");
  const e = new RoleRequired({ role: "admin", action: "run", what: 'the agent "Daily report"' });
  assert.equal(e.status, 403);
  assert.equal(e.type, "role_required");
  assert.equal(e.fields.requiredRole, "Administrator");
  assert.match(e.publicMessage, /do not have access to run the agent "Daily report"/);
  assert.match(e.publicMessage, /request Administrator access from your administrator/);
  assert.match(roleRequiredMessage({ role: "counselor", action: "create" }), /create this agent.*Counsellor role/);
});

test("who may act on which role", () => {
  assert.equal(mayActOnRole({ role: "admin" }, "admin"), true);
  assert.equal(mayActOnRole({ role: "user" }, "admin"), false);
  assert.equal(mayActOnRole({ role: "user" }, "user"), true);
  assert.equal(mayActOnRole({ role: "user" }, "marketing"), false);
});

test("a portal's refusal names the role when it says one", () => {
  assert.equal(requiredRoleFrom({ requiredRole: "Admin" }, ""), "Admin");
  assert.equal(requiredRoleFrom({}, "Only the Marketing role may run this"), "Marketing");
  assert.equal(requiredRoleFrom({}, "no active account"), null);
});

test("the chat focuses on the named portal and reports a portal refusal", async () => {
  assert.deepEqual(focusMessage([]), []);
  assert.match(focusMessage([{ id: "p1", persona: "AILA", portal: "ATLAS CRM" }])[0].content, /AILA \(ATLAS CRM\): project id "p1"/);
  const replies = [
    { text: "", toolCalls: [{ id: "c1", name: "atlas_project__read", arguments: { project: "p1", action: "ask_aila" } }] },
    { text: "You do not have access to that.", toolCalls: [] },
  ];
  const seen = [];
  const deps = {
    describe: async () => 'Project "p1" — ATLAS CRM',
    readParameters: () => ({ type: "object", properties: {} }),
    callRead: async () => {
      throw Object.assign(new Error("ATLAS CRM refused"), { portalRefused: true, portal: "ATLAS CRM", why: "Only the Administrator role may run this", requiredRole: "Administrator" });
    },
    callModel: async (m, opts) => {
      seen.push(opts.messages);
      return { model: "m", usage: {}, costUsd: 0, ...replies.shift() };
    },
  };
  const r = await answerQuestion(
    { message: "ask AILA to run the admin report", actor: { id: "u1", email: "a@b.c", role: "user" }, focus: [{ id: "p1", persona: "AILA", portal: "ATLAS CRM" }] },
    deps,
  );
  assert.equal(r.route, "answer");
  assert.deepEqual(r.accessDenied, { portal: "ATLAS CRM", requiredRole: "Administrator", message: "Only the Administrator role may run this" });
  assert.ok(seen[0].some((m) => m.role === "system" && /AILA \(ATLAS CRM\)/.test(m.content)));
});

test("a normal user is refused an administrator's agent with the role popup", async () => {
  const admin = { id: "u_1", email: "admin@x", role: "admin" };
  const user = { id: "u_2", email: "user@x", role: "user" };
  const other = { id: "u_3", email: "other@x", role: "user" };
  const cfg = {
    name: "Admin report",
    description: "Sends the admin report.",
    instructions: "You write the admin report.",
    steps: [{ title: "Fetch leads", details: "", tool: "atlas_project.read", successCriteria: "" }],
    trigger: { type: "manual", schedule: null },
  };
  const a = await createAgent(admin, cfg);
  assert.equal(a.ownerRole, "admin");
  for (const fn of [() => getAgent(user, a.id), () => getAgent(user, a.id, { action: "run" }), () => setAgentStatus(user, a.id, "activate"), () => updateAgent(user, a.id, cfg), () => deleteAgent(user, a.id)]) {
    await assert.rejects(fn, (e) => e instanceof RoleRequired && e.fields.requiredRole === "Administrator");
  }
  // The admin still opens it; another user's own agent stays private (not a role matter).
  assert.equal((await getAgent(admin, a.id)).id, a.id);
  const mine = await createAgent(user, { ...cfg, name: "Mine" });
  await assert.rejects(() => getAgent(other, mine.id), AgentNotFound);
});
