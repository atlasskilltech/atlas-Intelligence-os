// Approvals inbox (docs/AGENT_API_SPEC.md §2d): proposals from signed portal
// events and pulls, human-only decide actions, decisions as the named person.
// A fake portal speaks the contract.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-approvals-"));
process.env.INTERNAL_ALLOWED_HOSTS = "127.0.0.1";
process.env.CONNECTOR_ENCRYPTION_KEY = "test-master-key-0123456789abcdef";
process.env.OPENAI_API_KEY = "sk-test-secret-value-123456";

const repo = await import("../src/lib/connectors/projects/projectRepo.js");
const ev = await import("../src/lib/connectors/projects/projectEvents.js");
const pc = await import("../src/lib/connectors/projects/projectConnector.js");
const store = await import("../src/lib/approvals/approvalStore.js");
const ap = await import("../src/lib/approvals/approvals.js");

const KEY = "intos_fakeportalkey_0123456789abcdef";
const admin = { id: "u1", name: "Admin", email: "admin@atlasuniversity.edu.in", role: "admin" };
const staff = { id: "u2", name: "Komal", email: "komal@atlasuniversity.edu.in", role: "member" };

const proposal = (id, extra = {}) => ({
  id,
  kind: "reassign_leads",
  title: `Reassign leads ${id}`,
  summary: "12 leads untouched for 24 h",
  status: "proposed",
  category: "assign",
  audience: "internal",
  count: 12,
  reversible: true,
  agentOriginated: true,
  origin: "mission",
  agentName: "AILA",
  requestedBy: { name: "Komal", email: "Komal@AtlasUniversity.edu.in" },
  createdAt: new Date().toISOString(),
  evidence: "142 leads not opened for 24 h",
  preview: { lines: ["Kanishka, Kavya +10"], changes: [{ record: "Lead Kanishka", field: "Owner", from: "Priya", to: "Neha" }] },
  ...extra,
});

const portal = { pending: [proposal("act_1"), proposal("act_2")], calls: [], connect: [] };
const fake = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const send = (s, b) => {
      res.writeHead(s, { "Content-Type": "application/json" });
      res.end(JSON.stringify(b));
    };
    if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: "bad key" });
    const p = req.url.split("?")[0];
    portal.calls.push({ method: req.method, path: p, user: req.headers["x-intelligenceos-user"] || null, body: raw ? JSON.parse(raw) : null });
    if (p === "/manifest") {
      return send(200, {
        spec: "atlas-agent-api/1",
        project: { name: "ATLAS CRM" },
        key: { name: "k" },
        events: { register: "/connect" },
        actions: [
          { id: "search_leads", name: "Search leads", method: "GET", path: "/leads", risk: "read", params: [] },
          { id: "list_pending_actions", name: "Pending", method: "GET", path: "/actions/pending", risk: "read", params: [{ name: "limit", in: "query", type: "integer" }] },
          { id: "approve_action", name: "Approve", method: "POST", path: "/actions/{actionId}/approve", params: [{ name: "note", in: "body", type: "string" }] },
          { id: "reject_action", name: "Reject", method: "POST", path: "/actions/{actionId}/reject", params: [{ name: "note", in: "body", type: "string" }] },
        ],
      });
    }
    if (p === "/connect") {
      portal.connect.push(JSON.parse(raw));
      return send(200, { ok: true });
    }
    if (p === "/actions/pending") return send(200, { actions: portal.pending });
    const m = p.match(/^\/actions\/([^/]+)\/(approve|reject)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (req.headers["x-intelligenceos-user"] === "nobody@atlasuniversity.edu.in") return send(403, { error: "You are not this agent's approver." });
      const i = portal.pending.findIndex((x) => x.id === id);
      if (i < 0) return send(409, { error: "Not waiting any more." });
      const [x] = portal.pending.splice(i, 1);
      if (m[2] === "approve") return send(200, { action: { ...x, status: "done" }, result: { status: "done", summary: "12 leads reassigned" } });
      return send(200, { action: { ...x, status: "cancelled" } });
    }
    return send(404, { error: "no route" });
  });
});

let project;
let secret;
before(async () => {
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  project = await repo.connectProject(admin, { name: "ATLAS CRM", baseUrl: `http://127.0.0.1:${fake.address().port}`, key: KEY });
  await ev.registerEvents(project.id, { appUrl: "https://ios.atlas.test" });
  secret = portal.connect.at(-1).webhookSecret;
});
after(() => fake.close());

const headersOf = (o) => ({ get: (k) => o[String(k).toLowerCase()] ?? null });
const deliver = (event, data) => {
  const raw = JSON.stringify({ id: `evt_${crypto.randomBytes(6).toString("hex")}`, event, origin: "portal", occurredAt: new Date().toISOString(), data });
  return ev.receiveEvent(project.id, raw, headersOf({ "x-atlas-signature": ev.sign(secret, raw) }));
};

// ---------------------------------------------------------------------------
test("slimProposal: bounded, labelled, junk dropped; a final status is never undone", () => {
  const s = store.slimProposal(proposal("act_9", { category: "nonsense", audience: "?", url: "javascript:x", count: "7" }), { projectId: "p", portal: "ATLAS CRM" });
  assert.equal(s.key, "p:act_9");
  assert.equal(s.category, "other");
  assert.equal(s.audience, "unknown");
  assert.equal(s.url, null);
  assert.equal(s.count, 7);
  assert.equal(s.requestedBy.email, "komal@atlasuniversity.edu.in");
  assert.equal(store.slimProposal({ id: "bad id!" }, { projectId: "p", portal: "x" }), null);
  const done = { ...s, status: "done" };
  assert.equal(store.mergeProposal(done, { ...s, status: "proposed" }).status, "done");
});

test("human-only: agents never see or call approve / reject / list_pending_actions", async () => {
  const p = await repo.getProject(project.id);
  const forAgent = await pc.actionsFor(p, admin.email);
  assert.deepEqual(forAgent.actions.map((a) => a.id), ["search_leads"]);
  const forPerson = await pc.actionsFor(p, admin.email, { human: true });
  assert.ok(forPerson.actions.some((a) => a.id === "approve_action"));
  for (const opts of [{}, { tool: "write" }, { run: { id: "run_x", ownerEmail: admin.email, agentName: "x" }, human: true }]) {
    await assert.rejects(pc.callAction({ projectId: project.id, actionId: "approve_action", params: { actionId: "act_1" }, userEmail: admin.email, ...opts }), /only a person may do that/);
  }
  const described = await pc.describeProjects("write", { userEmail: admin.email });
  assert.ok(!/approve_action|reject_action/.test(described));
  assert.ok(!portal.calls.some((c) => /approve|reject/.test(c.path)), "nothing reached the portal");
});

test("action.proposed events land in the inbox; action.decided updates them", async () => {
  const r = await deliver("action.proposed", { action: proposal("act_1") });
  assert.deepEqual(r, { accepted: true, event: "action.proposed", stored: 1 });
  await deliver("action.proposed", { actions: [proposal("act_2"), proposal("act_3", { status: "proposed" })] });
  let inbox = await ap.listInbox(admin);
  assert.deepEqual(inbox.items.map((x) => x.id).sort(), ["act_1", "act_2", "act_3"]);
  assert.equal(inbox.portals[0].supported, true);
  // the portal decided act_3 itself
  await deliver("action.decided", { action: proposal("act_3", { status: "done", decidedBy: { name: "Priya", email: "p@x.in" } }) });
  inbox = await ap.listInbox(admin);
  assert.deepEqual(inbox.items.map((x) => x.id).sort(), ["act_1", "act_2"]);
  assert.equal(inbox.decided.find((x) => x.id === "act_3").status, "done");
  // proposals stay out of the agent mirror's change log
  const m = await ev.getMirror(project.id);
  assert.ok(!m.log.some((l) => l.event.startsWith("action.")));
});

test("visibility: admins see all; others only their own requests or a portal they approve for", async () => {
  assert.equal((await ap.listInbox(staff)).items.length, 2, "Komal asked for them");
  assert.equal((await ap.listInbox({ id: "u3", email: "other@x.in", role: "member" })).items.length, 0);
  await ap.savePortalSettings(admin, project.id, { notify: "Other@X.in, bad, other@x.in" });
  assert.deepEqual((await ap.getApprovalSettings()).portals[project.id].notify, ["other@x.in"]);
  assert.equal((await ap.listInbox({ id: "u3", email: "other@x.in", role: "member" })).items.length, 2);
  await assert.rejects(ap.savePortalSettings(staff, project.id, { notify: [] }), /Only administrators/);
});

test("approve: decided in the portal AS the person; the outcome is stored", async () => {
  const r = await ap.decide(admin, `${project.id}:act_1`, { decision: "approve", note: "Go" });
  assert.equal(r.item.status, "done");
  assert.equal(r.item.decision.by.email, admin.email);
  assert.equal(r.item.decision.via, "inbox");
  assert.equal(r.result.summary, "12 leads reassigned");
  const call = portal.calls.find((c) => c.path === "/actions/act_1/approve");
  assert.equal(call.user, admin.email);
  assert.deepEqual(call.body, { note: "Go" });
  await assert.rejects(ap.decide(admin, `${project.id}:act_1`, { decision: "approve" }), /already done/);
});

test("reject with a note; a portal refusal and a 409 are reported plainly", async () => {
  await assert.rejects(ap.decide({ id: "x", email: "nobody@atlasuniversity.edu.in", role: "admin" }, `${project.id}:act_2`, { decision: "approve" }), /not this agent's approver/);
  const r = await ap.decide(admin, `${project.id}:act_2`, { decision: "reject", note: "Already handled by Mumbai" });
  assert.equal(r.item.status, "cancelled");
  assert.equal(portal.calls.at(-1).body.note, "Already handled by Mumbai");
  // decided in the portal meanwhile → 409 → the inbox is brought up to date
  await deliver("action.proposed", { action: proposal("act_4") });
  await assert.rejects(ap.decide(admin, `${project.id}:act_4`, { decision: "approve" }), /no longer waiting/);
  assert.equal((await store.getProposal(`${project.id}:act_4`)).status, "cancelled");
  await assert.rejects(ap.decide(staff, `${project.id}:act_9`, { decision: "approve" }), /not in the inbox/);
});

test("refresh: pulls what is waiting; items gone from the portal are marked decided there", async () => {
  portal.pending = [proposal("act_5")];
  await deliver("action.proposed", { action: proposal("act_6") });
  const r = await ap.refreshInbox(admin);
  assert.deepEqual(r.refreshed.map((x) => x.ok), [true]);
  assert.deepEqual(r.items.map((x) => x.id), ["act_5"]);
  const gone = await store.getProposal(`${project.id}:act_6`);
  assert.equal(gone.status, "cancelled");
  assert.equal(gone.resolvedElsewhere, true);
  assert.equal(portal.calls.find((c) => c.path === "/actions/pending").user, admin.email);
});
