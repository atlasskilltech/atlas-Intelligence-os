// Email Log & Block List contract v1 (IntelligenceOS side): signed `email.sent`
// ingest, the log query / filters / CSV, the block list (add / remove / push to
// every portal that advertises `emailBlocklist`) and the owner's one-time seed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-email-log-"));
process.env.INTERNAL_ALLOWED_HOSTS = "127.0.0.1";
process.env.CONNECTOR_ENCRYPTION_KEY = "test-master-key-0123456789abcdef";

const manifest = await import("../src/lib/connectors/projects/manifest.js");
const repo = await import("../src/lib/connectors/projects/projectRepo.js");
const ev = await import("../src/lib/connectors/projects/projectEvents.js");
const store = await import("../src/lib/emailLog/emailLogStore.js");
const bl = await import("../src/lib/emailLog/emailBlocklist.js");

const KEY = "intos_fakeprojectkey_0123456789abcdef";
const admin = { id: "local-user", name: "Admin", email: "admin@atlasuniversity.edu.in", role: "admin" };
const member = { id: "u2", name: "Staff", email: "staff@atlasuniversity.edu.in", role: "user" };

// ---- Fake portals ---------------------------------------------------------------
const seen = { connect: [], pushes: [] };
let refuse = false;
const upgrades = new Set(); // portals "deployed" with the block list after they were connected
function portal(name, { blocklist = true } = {}) {
  return http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const send = (status, body) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401, { error: "bad key" });
      const p = req.url.replace(/^\/api\/intos\/v1/, "").split("?")[0];
      if (req.method === "GET" && p === "/manifest") {
        return send(200, {
          spec: "atlas-agent-api/1",
          project: { name },
          events: { register: "/connect" },
          ...(blocklist || upgrades.has(name) ? { emailBlocklist: { push: "/email-blocklist" }, emailLog: { event: "email.sent" } } : {}),
          actions: [{ id: "list_agents", name: "List agents", method: "GET", path: "/agents", risk: "read", params: [] }],
        });
      }
      if (req.method === "POST" && p === "/connect") {
        seen.connect.push({ name, ...JSON.parse(raw) });
        return send(200, { success: true });
      }
      if (req.method === "POST" && p === "/email-blocklist") {
        if (refuse && name === "ATLAS LearnX") return send(503, { error: "maintenance" });
        const body = JSON.parse(raw);
        seen.pushes.push({ name, body });
        return send(200, { ok: true, count: body.blocked.length });
      }
      return send(404, { error: "no route" });
    });
  });
}
const crm = portal("ATLAS CRM");
const learnx = portal("ATLAS LearnX");
const old = portal("ATLAS Old Portal", { blocklist: false });
let projCrm, projLearnx, projOld;
const urlOf = (s) => `http://127.0.0.1:${s.address().port}/api/intos/v1`;
before(async () => {
  for (const s of [crm, learnx, old]) await new Promise((r) => s.listen(0, "127.0.0.1", r));
});
after(() => [crm, learnx, old].forEach((s) => s.close()));

const headersOf = (o) => ({ get: (k) => o[String(k).toLowerCase()] ?? null });
const signed = (secret, payload) => {
  const raw = JSON.stringify(payload);
  return { raw, headers: headersOf({ "x-atlas-signature": ev.sign(secret, raw) }) };
};
const secretOf = (name) => seen.connect.filter((c) => c.name === name).at(-1).webhookSecret;
const email = (over = {}) => ({
  id: `m_${crypto.randomBytes(5).toString("hex")}`,
  at: new Date().toISOString(),
  subject: "Your interview tomorrow",
  from: "ATLAS CRM <noreply@atlasuniversity.edu.in>",
  to: ["Student One <Student.One@gmail.com>"],
  cc: [],
  bcc: ["tech@atlasuniversity.edu.in"],
  blocked: [],
  kind: "external",
  agent: null,
  status: "sent",
  error: null,
  ...over,
});

// ---------------------------------------------------------------------------
test("manifest: emailBlocklist.push and emailLog are kept; malformed is ignored", () => {
  const doc = { spec: manifest.SPEC_VERSION, project: { name: "X" }, actions: [] };
  const m = manifest.parseManifest({ ...doc, emailBlocklist: { push: "/email-blocklist" }, emailLog: { event: "email.sent" } });
  assert.deepEqual(m.emailBlocklist, { push: "/email-blocklist" });
  assert.deepEqual(m.emailLog, { event: "email.sent" });
  for (const bad of [{ push: "https://evil.test/x" }, { push: "/../x" }, "nope"]) {
    assert.equal(manifest.parseManifest({ ...doc, emailBlocklist: bad }).emailBlocklist, undefined, JSON.stringify(bad));
  }
  assert.equal(manifest.parseManifest(doc).emailBlocklist, undefined);
});

test("pure helpers: bare addresses, IST day, event time from any envelope", () => {
  assert.equal(store.bareAddress("Hina T <Hina.Thakkar@AtlasUniversity.edu.in>"), "hina.thakkar@atlasuniversity.edu.in");
  assert.equal(store.bareAddress("not an address"), "");
  assert.equal(store.istDay(Date.parse("2026-12-19T19:00:00Z")), "2026-12-20", "after 18:30 UTC is the next IST day");
  const h = headersOf({});
  assert.equal(ev.eventTime({ at: "2026-12-20T10:00:00Z" }, h), Date.parse("2026-12-20T10:00:00Z"));
  assert.equal(ev.eventTime({ occurredAt: "2026-12-20T10:00:00Z" }, h), Date.parse("2026-12-20T10:00:00Z"));
  assert.equal(ev.eventTime({ timestamp: 1766224800 }, h), 1766224800000);
  assert.ok(Number.isNaN(ev.eventTime({}, h)));
});

test("connect: three portals register their callbacks", async () => {
  projCrm = await repo.connectProject(admin, { name: "ATLAS CRM", baseUrl: urlOf(crm), key: KEY });
  projLearnx = await repo.connectProject(admin, { name: "ATLAS LearnX", baseUrl: urlOf(learnx), key: KEY });
  projOld = await repo.connectProject(admin, { name: "ATLAS Old Portal", baseUrl: urlOf(old), key: KEY });
  for (const p of [projCrm, projLearnx, projOld]) assert.equal((await ev.registerEvents(p.id, { appUrl: "https://ios.atlas.test" })).registered, true);
  assert.deepEqual(projCrm.manifest.emailBlocklist, { push: "/email-blocklist" });
  assert.equal(projOld.manifest.emailBlocklist, undefined);
});

test("ingest: signed email.sent rows are stored, attributed by the callback's project", async () => {
  const rows = [
    email({ subject: "Offer letter", kind: "external" }),
    email({ subject: "Daily digest", kind: "agent", agent: "AILA", to: ["owner@atlasuniversity.edu.in"], bcc: [] }),
    email({ subject: "Payment failed", kind: "system", status: "failed", error: "SMTP 550" }),
  ];
  // Envelope { id, event, at, portal, data } — the body's `portal` is NOT trusted.
  const a = signed(secretOf("ATLAS CRM"), { id: "evt_crm_1", event: "email.sent", at: new Date().toISOString(), portal: "ATLAS LearnX", data: { emails: rows } });
  const r = await ev.receiveEvent(projCrm.id, a.raw, a.headers);
  assert.equal(r.accepted, true);
  assert.equal(r.stored, 3);

  // LearnX's own envelope { id, event, platform, origin, occurredAt, data }.
  const b = signed(secretOf("ATLAS LearnX"), {
    id: "evt_lx_1",
    event: "email.sent",
    platform: "atlas-learnx",
    origin: "portal",
    occurredAt: new Date().toISOString(),
    data: { emails: [email({ subject: "Course reminder", to: ["heena.thakkar@atlasuniversity.edu.in"], blocked: ["heena.thakkar@atlasuniversity.edu.in"], status: "blocked", kind: "system" })] },
  });
  assert.equal((await ev.receiveEvent(projLearnx.id, b.raw, b.headers)).stored, 1);

  const q = await store.queryEmails({});
  assert.equal(q.total, 4);
  assert.equal(q.rows.filter((x) => x.projectId === projCrm.id).length, 3);
  assert.ok(q.rows.every((x) => (x.projectId === projCrm.id ? x.portal === "ATLAS CRM" : x.portal === "ATLAS LearnX")));
  const offer = q.rows.find((x) => x.subject === "Offer letter");
  assert.deepEqual(offer.to, ["student.one@gmail.com"], "bare, lower-case");
  assert.equal(offer.from, "noreply@atlasuniversity.edu.in");
  assert.equal(JSON.stringify(q.rows).includes("html"), false, "no bodies");

  // The mirror's change log is not flooded by email events.
  assert.equal((await ev.getMirror(projCrm.id)).log.length, 0);
});

test("ingest: bad signature 401, replay ignored, stale refused", async () => {
  const payload = { id: "evt_crm_2", event: "email.sent", at: new Date().toISOString(), data: { emails: [email({ subject: "Replay me" })] } };
  const forged = signed("whsec_wrong", payload);
  await assert.rejects(ev.receiveEvent(projCrm.id, forged.raw, forged.headers), (e) => e.status === 401);
  const ok = signed(secretOf("ATLAS CRM"), payload);
  await assert.rejects(ev.receiveEvent(projCrm.id, ok.raw, headersOf({})), (e) => e.status === 401, "no signature");
  // LearnX's secret does not work for CRM's callback.
  const cross = signed(secretOf("ATLAS LearnX"), payload);
  await assert.rejects(ev.receiveEvent(projCrm.id, cross.raw, cross.headers), (e) => e.status === 401);

  assert.equal((await ev.receiveEvent(projCrm.id, ok.raw, ok.headers)).stored, 1);
  const again = await ev.receiveEvent(projCrm.id, ok.raw, ok.headers);
  assert.equal(again.duplicate, true);
  assert.equal((await store.queryEmails({ q: "replay me" })).total, 1, "a replay stores nothing twice");

  const stale = signed(secretOf("ATLAS CRM"), { ...payload, id: "evt_old", at: new Date(Date.now() - 3_600_000).toISOString() });
  await assert.rejects(ev.receiveEvent(projCrm.id, stale.raw, stale.headers), (e) => e.status === 400);
});

test("query: filters by portal, kind, status, recipient / subject search and date range", async () => {
  assert.equal((await store.queryEmails({ portal: projLearnx.id })).total, 1);
  assert.equal((await store.queryEmails({ kind: "agent" })).rows[0].agent, "AILA");
  assert.equal((await store.queryEmails({ status: "failed" })).rows[0].error, "SMTP 550");
  assert.equal((await store.queryEmails({ status: "blocked" })).rows[0].blocked[0], "heena.thakkar@atlasuniversity.edu.in");
  assert.equal((await store.queryEmails({ q: "STUDENT.ONE" })).total, 3, "search is case-insensitive over recipients");
  assert.equal((await store.queryEmails({ q: "offer" })).total, 1, "and subjects");
  assert.equal((await store.queryEmails({ from: "2020-01-01", to: "2020-01-02" })).total, 0);
  const f = store.normaliseFilters({ from: "2001-01-01", kind: "nope" });
  assert.equal(f.kind, "");
  assert.ok(f.from >= store.istDay(Date.now() - store.RETENTION_DAYS * 86_400_000), "range is bounded to the retention window");
  const page = await store.queryEmails({}, { limit: 2, offset: 0 });
  assert.equal(page.rows.length, 2);
  assert.ok(page.rows[0].at >= page.rows[1].at, "newest first");
});

test("CSV: header, IST time, joined recipients, formula-safe cells", async () => {
  const r = email({ subject: "=HYPERLINK(\"x\")", to: ["a@b.co", "c@d.co"] });
  const row = store.slimEmail({ ...r, at: "2026-12-20T08:30:00Z" }, { projectId: "p1", portal: "ATLAS CRM", receivedAt: new Date().toISOString() });
  const csv = store.toCsv([row]);
  assert.ok(csv.startsWith("\uFEFFTime (IST),Portal,Agent,Kind,Status,Subject"));
  assert.ok(csv.includes("20-12-2026 14:00:00"));
  assert.ok(csv.includes("a@b.co; c@d.co"));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), "a formula is defused");
});

test("seed: the owner's two addresses are blocked once, by system, and pushed", async () => {
  seen.pushes.length = 0;
  const s = await bl.blocklistStatus(admin);
  assert.deepEqual(s.blocked.map((b) => b.email).sort(), [...bl.SEED_EMAILS].sort());
  assert.ok(s.blocked.every((b) => b.reason === "Blocked at owner's request" && b.by === "system"));
  await bl.schedulePush();
  assert.deepEqual(seen.pushes.map((p) => p.name).sort(), ["ATLAS CRM", "ATLAS LearnX"], "only portals that advertise emailBlocklist");
  assert.equal(seen.pushes[0].body.blocked.length, 2);
  assert.ok(seen.pushes[0].body.version);
  assert.equal(await bl.ensureSeeded(), false, "never runs twice");
});

test("block list: add / remove push the whole list to every portal; removal of a seed is final", async () => {
  await assert.rejects(bl.addBlocked(member, { email: "x@y.co" }), (e) => e.status === 403);
  await assert.rejects(bl.addBlocked(admin, { email: "not-an-email" }), (e) => e.status === 400 && !!e.fields.email);

  seen.pushes.length = 0;
  const add = await bl.addBlocked(admin, { email: "Student One <STUDENT.ONE@gmail.com>", reason: "Asked us to stop" });
  assert.equal(add.added, true);
  assert.equal(add.entry.email, "student.one@gmail.com");
  assert.equal(add.entry.by, admin.email);
  assert.equal(add.pushes.length, 2);
  assert.ok(add.pushes.every((p) => p.ok && p.count === 3));
  const body = seen.pushes[0].body;
  assert.deepEqual(Object.keys(body.blocked[0]).sort(), ["at", "by", "email", "reason"]);
  assert.ok(body.blocked.some((b) => b.email === "student.one@gmail.com"), "the list REPLACES the portal's list");

  assert.equal((await bl.addBlocked(admin, { email: "student.one@gmail.com" })).added, false, "no duplicate");

  seen.pushes.length = 0;
  await bl.removeBlocked(admin, "hina.thakkar@atlasuniversity.edu.in");
  assert.equal(seen.pushes.length, 2);
  assert.ok(!seen.pushes[0].body.blocked.some((b) => b.email === "hina.thakkar@atlasuniversity.edu.in"));
  await assert.rejects(bl.removeBlocked(admin, "hina.thakkar@atlasuniversity.edu.in"), (e) => e.status === 404);
  await bl.ensureSeeded();
  const after = await bl.blocklistStatus(admin);
  assert.ok(!after.blocked.some((b) => b.email === "hina.thakkar@atlasuniversity.edu.in"), "the seed never re-adds a removed address");
  const file = JSON.parse(await readFile(path.join(process.env.DATA_DIR, "email-blocklist.json"), "utf8"));
  assert.ok(file.seeds[bl.SEED_ID]);
});

test("push status: a failing portal is recorded per portal; Push now repairs it; re-push on connect", async () => {
  refuse = true;
  const res = await bl.pushBlocklist();
  const lx = res.find((r) => r.projectId === projLearnx.id);
  assert.equal(lx.ok, false);
  assert.match(lx.error, /HTTP 503/);
  let s = await bl.blocklistStatus(admin);
  const byId = Object.fromEntries(s.portals.map((p) => [p.id, p]));
  assert.equal(byId[projLearnx.id].push.ok, false);
  assert.equal(byId[projCrm.id].push.ok, true);
  assert.equal(byId[projOld.id].supported, false);
  assert.equal(byId[projOld.id].push, null);

  refuse = false;
  seen.pushes.length = 0;
  const one = await bl.pushBlocklistTo(projLearnx.id);
  assert.equal(one.ok, true);
  assert.deepEqual(seen.pushes.map((p) => p.name), ["ATLAS LearnX"], "a (re)connect pushes to that portal alone");
  s = await bl.blocklistStatus(admin);
  assert.equal(s.portals.find((p) => p.id === projLearnx.id).push.ok, true);
  assert.equal(await bl.pushBlocklistTo(projOld.id), null, "a portal without emailBlocklist is skipped");
  await assert.rejects(bl.blocklistStatus(member), (e) => e.status === 403);
});

test("a portal updated after it was connected is re-checked, picked up and pushed (no reconnect)", async () => {
  let s = await bl.blocklistStatus(admin, { force: true });
  let o = s.portals.find((p) => p.id === projOld.id);
  assert.equal(o.supported, false);
  assert.equal(o.check.outcome, "old", "the page says the live portal is still the old version");

  upgrades.add("ATLAS Old Portal"); // the portal gets deployed with the block list
  seen.pushes.length = 0;
  s = await bl.blocklistStatus(admin); // throttled: not re-read within 10 minutes
  assert.equal(s.portals.find((p) => p.id === projOld.id).supported, false);

  const now = await bl.refreshStaleManifests({ force: true }); // "Check portals & push" / the 30-minute timer
  assert.deepEqual(now, [projOld.id]);
  assert.deepEqual(seen.pushes.map((p) => p.name), ["ATLAS Old Portal"], "pushed to it alone, straight away");
  s = await bl.blocklistStatus(admin);
  o = s.portals.find((p) => p.id === projOld.id);
  assert.equal(o.supported, true);
  assert.equal(o.push.ok, true);
  assert.deepEqual(await bl.refreshStaleManifests({ force: true }), [], "a portal that takes the list is not re-read");
});
