// Approvals phase 2 — autonomy policy: pure guardrails, then end to end
// against a fake §2d portal (automatic decisions AS the admin who set it).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-autonomy-"));
process.env.INTERNAL_ALLOWED_HOSTS = "127.0.0.1";
process.env.CONNECTOR_ENCRYPTION_KEY = "test-master-key-0123456789abcdef";
process.env.OPENAI_API_KEY = "sk-test-secret-value-123456";

const repo = await import("../src/lib/connectors/projects/projectRepo.js");
const ev = await import("../src/lib/connectors/projects/projectEvents.js");
const pc = await import("../src/lib/connectors/projects/projectConnector.js");
const store = await import("../src/lib/approvals/approvalStore.js");
const ap = await import("../src/lib/approvals/approvals.js");
const au = await import("../src/lib/approvals/autonomy.js");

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


const until = async (fn, ms = 3000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return false;
};
const ACT = { level: "act", categories: { note: "auto", task: "auto", assign: "auto" }, maxCount: 20, dailyCap: 2, runAs: { email: admin.email } };
const item = (extra = {}) => ({ ...store.slimProposal(proposal("x"), { projectId: "p", portal: "CRM" }), ...extra });

// ---------------------------------------------------------------------------
test("evaluate: the hard guardrails win over any policy", () => {
  assert.equal(au.evaluate(item(), ACT).action, "approve");
  assert.equal(au.evaluate(item(), null).action, "ask", "no policy = propose");
  assert.equal(au.evaluate(item(), { ...ACT, paused: true }).action, "ask");
  assert.equal(au.evaluate(item(), { ...ACT, runAs: null }).action, "ask");
  assert.match(au.evaluate(item({ agentOriginated: false }), ACT).reason, /A person asked/);
  assert.match(au.evaluate(item({ audience: "external" }), ACT).reason, /outside staff/);
  assert.match(au.evaluate(item({ audience: "unknown" }), ACT).reason, /didn't say who/);
  assert.match(au.evaluate(item({ reversible: false }), ACT).reason, /can't be undone/);
  assert.match(au.evaluate(item({ count: null }), ACT).reason, /how many/);
  assert.match(au.evaluate(item({ count: 21 }), ACT).reason, /limit is 20/);
  for (const c of au.NEVER_AUTO) assert.equal(au.evaluate(item({ category: c }), { ...ACT, categories: { [c]: "auto" } }).action, "ask", c);
  assert.match(au.evaluate(item({ category: "update" }), ACT).reason, /set to ask/);
  assert.match(au.evaluate(item(), ACT, { usedToday: 2 }).reason, /daily limit/);
  assert.equal(au.evaluate(item({ expiresAt: new Date(Date.now() - 1000).toISOString() }), ACT).action, "ask");
  assert.equal(au.evaluate(item(), { ...ACT, level: "observe" }).action, "reject");
  assert.equal(au.evaluate(item({ agentOriginated: false }), { ...ACT, level: "observe" }).action, "ask", "observe never declines what a person asked for");
});

test("cleanPolicy: only known keys, within limits, acts as the admin who saved it", () => {
  const p = au.cleanPolicy({ level: "act", categories: { note: "auto", message: "auto", junk: 1 }, maxCount: 999, dailyCap: -3, runAs: { email: "evil@x.in" }, extra: 1 }, admin);
  assert.deepEqual(p.categories, { note: "auto", task: "ask", reminder: "ask", assign: "ask", update: "ask" });
  assert.equal(p.maxCount, au.MAX_MAX_COUNT);
  assert.equal(p.dailyCap, 0);
  assert.equal(p.runAs.email, admin.email, "runAs is never taken from the request");
  assert.equal(p.extra, undefined);
  assert.throws(() => au.cleanPolicy({ level: "act" }, { role: "admin", name: "no email" }), /email address/);
  assert.equal(au.istDay(Date.parse("2026-12-21T19:00:00Z")), "2026-12-22");
});

test("act within limits: allowed proposals are approved as the admin; the rest wait; the cap holds", async () => {
  await assert.rejects(ap.savePortalSettings(staff, project.id, { policy: ACT }), /Only administrators/);
  await ap.savePortalSettings(admin, project.id, { policy: ACT });
  portal.pending = [proposal("a1"), proposal("a2", { audience: "external" }), proposal("a3"), proposal("a4"), proposal("a5", { agentOriginated: false })];
  await deliver("action.proposed", { actions: portal.pending });
  assert.ok(await until(async () => (await store.getProposal(`${project.id}:a3`))?.status === "done"));
  const st = async (id) => (await store.getProposal(`${project.id}:${id}`)).status;
  assert.equal(await st("a1"), "done");
  assert.equal(await st("a2"), "proposed", "external waits");
  assert.equal(await st("a4"), "proposed", "over the daily cap of 2");
  assert.equal(await st("a5"), "proposed", "a person asked");
  const d = await store.getProposal(`${project.id}:a1`);
  assert.equal(d.decision.via, "policy");
  assert.equal(d.decision.by.email, admin.email);
  assert.equal(portal.calls.find((c) => c.path === "/actions/a1/approve").user, admin.email, "the portal acts as the admin");
  const inbox = await ap.listInbox(admin);
  assert.deepEqual(inbox.portals[0].today, { approved: 2, rejected: 0 });
  assert.equal(inbox.portals[0].policy.level, "act");
});

test("observe declines what the agent prepares on its own; pause stops everything", async () => {
  await ap.savePortalSettings(admin, project.id, { policy: { level: "observe" } });
  portal.pending = [proposal("o1"), proposal("o2", { agentOriginated: false })];
  await deliver("action.proposed", { actions: portal.pending });
  assert.ok(await until(async () => (await store.getProposal(`${project.id}:o1`))?.status === "cancelled"));
  assert.match(portal.calls.find((c) => c.path === "/actions/o1/reject").body.note, /Observe/);
  assert.equal((await store.getProposal(`${project.id}:o2`)).status, "proposed");

  await ap.savePortalSettings(admin, project.id, { policy: { ...ACT, paused: true } });
  portal.pending = [proposal("p1")];
  await deliver("action.proposed", { actions: portal.pending });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal((await store.getProposal(`${project.id}:p1`)).status, "proposed");
  assert.ok(!portal.calls.some((c) => c.path.startsWith("/actions/p1/")));
});

test("the day's summary is claimed once per portal, only in the evening (IST)", async () => {
  const sent = [];
  const send = async (m) => sent.push(m);
  const noon = Date.parse(`${au.istDay()}T06:30:00Z`); // 12:00 IST
  assert.deepEqual(await au.sendDigests({ now: noon, send }), { sent: 0 });
  const evening = Date.parse(`${au.istDay()}T14:30:00Z`); // 20:00 IST
  const r1 = await au.sendDigests({ now: evening, send });
  const r2 = await au.sendDigests({ now: evening, send });
  assert.equal(r1.reason, "email not set up"); // no SMTP in tests — but the claim is made
  assert.deepEqual(r2, { sent: 0 }, "never twice");
  const u = await au.readUsage();
  assert.ok(u.digests[`${au.istDay(evening)}:${project.id}`]);
});

test("learning: a change a person declined is declined again (as them, with their note); a person's request never is", async () => {
  await ap.savePortalSettings(admin, project.id, { policy: { level: "propose" } });
  portal.pending = [proposal("r1", { dedupeKey: "reassign:lead42" })];
  await deliver("action.proposed", { actions: portal.pending });
  await ap.decide(staff, `${project.id}:r1`, { decision: "reject", note: "Mumbai team owns these" });
  portal.pending = [proposal("r2", { dedupeKey: "reassign:lead42" }), proposal("r3", { dedupeKey: "reassign:lead42", agentOriginated: false })];
  await deliver("action.proposed", { actions: portal.pending });
  assert.ok(await until(async () => (await store.getProposal(`${project.id}:r2`))?.status === "cancelled"));
  const r2 = await store.getProposal(`${project.id}:r2`);
  assert.equal(r2.decision.via, "learned");
  assert.equal(r2.decision.by.email, staff.email);
  const call = portal.calls.find((c) => c.path === "/actions/r2/reject");
  assert.equal(call.user, staff.email);
  assert.match(call.body.note, /Komal declined the same change on .* “Mumbai team owns these”/);
  assert.equal((await store.getProposal(`${project.id}:r3`)).status, "proposed", "a person asked: never suppressed");
});

test("learningStats: counts people's decisions per kind and suggests allowing a trusted kind", async () => {
  const lr = await import("../src/lib/approvals/learning.js");
  const at = (i) => new Date(Date.now() - i * 60_000).toISOString();
  const row = (i, decision, extra = {}) => ({ ...item({ key: `p:${i}`, kind: "add_note", category: "note", status: decision === "approve" ? "done" : "cancelled" }), decision: { decision, by: admin, via: "inbox", note: decision === "reject" ? "no" : "", at: at(i) }, ...extra });
  const rows = [...Array.from({ length: 10 }, (_, i) => row(i, "approve")), row(20, "reject"), { ...row(30, "approve"), decision: { decision: "approve", via: "policy", by: admin, at: at(30) } }];
  const s = lr.learningStats(rows, { portals: {} }).p[0];
  assert.equal(s.approved, 10, "policy decisions don't count");
  assert.equal(s.rejected, 1);
  assert.equal(s.streak, 10);
  assert.match(s.suggest, /last 10/);
  assert.equal(lr.learningStats(rows, { portals: { p: { policy: { level: "act", categories: { note: "auto" } } } } }).p[0].suggest, null, "already allowed");
  const ext = rows.map((r) => ({ ...r, audience: "external" }));
  assert.equal(lr.learningStats(ext).p[0].suggest, null, "never suggested for external changes");
  assert.equal(lr.findRepeat(item({ key: "p:new", dedupeKey: "d" }), [{ ...row(1, "reject"), dedupeKey: "d", decision: { decision: "reject", by: admin, via: "inbox", at: new Date(Date.now() - 15 * 86_400_000).toISOString() } }]), null, "older than 14 days");
});
