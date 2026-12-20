// ATLAS Agent Autonomy Standard — the IntelligenceOS hub side: background
// activity pull, the "active" state, live waiting counts + mission health,
// the merged feed, stale-approval expiry on every tick, the number check and
// the seeded standing NEXUS agents. Offline: every I/O is stubbed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-autonomy-"));
process.env.OPENAI_API_KEY = "sk-test-secret-value-123456";
process.env.CONNECTOR_ENCRYPTION_KEY = "test-master-key-0123456789abcdef";

const core = await import("../src/lib/activity/activityCore.js");
const net = await import("../src/lib/activity/agentNetwork.js");
const nc = await import("../src/lib/engine/numberCheck.js");
const { verifyNumbers } = await import("../src/lib/assistant/assistant.js");
const sched = await import("../src/lib/scheduler/scheduler.js");
const seeds = await import("../src/lib/agents/networkSeeds.js");
const agents = await import("../src/lib/agents/agentRepo.js");
const { encryptSecret } = await import("../src/lib/security/secretBox.js");

const NOW = Date.parse("2026-12-18T06:00:00Z");
const at = (minAgo) => new Date(NOW - minAgo * 60_000).toISOString();

// ---------------------------------------------------------------------------
// Status: active / waiting / mission health
// ---------------------------------------------------------------------------
test("state: active when the newest activity is under 15 min old, idle after", () => {
  const entry = (min) => ({ status: { state: "idle", at: at(1), waitingConfirmations: 0 }, activity: [{ id: "a", kind: "action", state: "done", title: "Updated 3 leads", at: at(min) }] });
  assert.equal(core.effectiveState(entry(5), NOW), "active");
  assert.equal(core.effectiveState(entry(14.9), NOW), "active");
  assert.equal(core.effectiveState(entry(16), NOW), "idle");
  // the portal's lastActivityAt counts too
  assert.equal(core.effectiveState({ status: { at: at(1), lastActivityAt: at(3) }, activity: [] }, NOW), "active");
  // a plain IntelligenceOS read does not make the agent active
  assert.equal(core.effectiveState({ status: { at: at(1) }, activity: [{ id: "r", kind: "brain", state: "done", title: "Brain read by IntelligenceOS", at: at(1) }] }, NOW), "idle");
  // waiting (live items) and working still win
  assert.equal(core.effectiveState({ ...entry(5), status: { at: at(1), waitingConfirmations: 2 } }, NOW), "waiting");
  assert.equal(core.effectiveState({ ...entry(5), status: { state: "working", at: at(1) } }, NOW), "working");
});

test("status: waitingForOwner, oldestWaitingAt and mission_health are kept, bounded", () => {
  const s = core.slimStatus(
    { waitingConfirmations: 4, waitingForOwner: 3, oldestWaitingAt: at(3000), mission_health: { lastDailyRunAt: at(60), lastDailyOk: true, missionsEnabled: 2, extra: "x" } },
    { at: at(0) },
  );
  assert.equal(s.waitingConfirmations, 4);
  assert.equal(s.waitingForOwner, 3);
  assert.equal(s.oldestWaitingAt, at(3000));
  assert.deepEqual(s.missionHealth, { lastDailyRunAt: at(60), lastDailyOk: true, missionsEnabled: 2 });
  const bare = core.slimStatus({ waitingConfirmations: 1 }, { at: at(0) });
  assert.equal(bare.waitingForOwner, null);
  assert.equal(bare.missionHealth, null);
  assert.equal(core.slimMissionHealth({ lastDailyOk: "yes" }).lastDailyOk, null);
});

test("portal node carries waitingForOwner / oldestWaitingAt / missionHealth", () => {
  const agent = { id: "crm", persona: "AILA", activityAction: "aila_activity", askAction: "ask_aila", brainAction: "aila_brain", memoryAction: "aila_memory" };
  const project = { id: "crm", enabled: true, status: "connected", baseUrl: "https://crm.example.edu/api", manifest: { actions: [{ id: "aila_activity" }] } };
  const status = core.slimStatus({ waitingConfirmations: 2, waitingForOwner: 1, oldestWaitingAt: at(10), mission_health: { lastDailyRunAt: at(30), lastDailyOk: false, missionsEnabled: 3 } }, { at: at(0) });
  const n = net.portalNode(agent, project, { status, activity: [] }, null, NOW);
  assert.equal(n.state, "waiting");
  assert.equal(n.waitingForOwner, 1);
  assert.equal(n.oldestWaitingAt, at(10));
  assert.equal(n.missionHealth.lastDailyOk, false);
  const t = net.summarizeForTool({ generatedAt: at(0), nexus: { persona: "NEXUS", recent: [] }, agents: [n] }, { persona: "AILA" });
  assert.equal(t.agents[0].waitingForOwner, 1);
  assert.equal(t.agents[0].missionHealth.missionsEnabled, 3);
});

test("NEXUS from runs: active when a run finished in the last 15 min", () => {
  const r = net.nexusFromRuns([{ id: "run_x", agentName: "Daily", status: "succeeded", startedAt: at(6), finishedAt: at(5) }], NOW);
  assert.equal(r.state, "active");
  assert.equal(net.nexusFromRuns([{ id: "run_y", agentName: "Daily", status: "succeeded", startedAt: at(40), finishedAt: at(30) }], NOW).state, "idle");
});

// ---------------------------------------------------------------------------
// Feed
// ---------------------------------------------------------------------------
test("plain reads by IntelligenceOS are recognised; work is not", () => {
  assert.equal(core.isPlainRead({ kind: "brain", title: "Brain read by IntelligenceOS" }), true);
  assert.equal(core.isPlainRead({ kind: "intos", title: "IntelligenceOS fetched activity" }), true);
  assert.equal(core.isPlainRead({ kind: "memory", title: "Memory served to NEXUS" }), true);
  assert.equal(core.isPlainRead({ kind: "brain", title: "Brain rebuilt (12 collections)" }), false);
  assert.equal(core.isPlainRead({ kind: "ask", title: "IntelligenceOS read the brain and asked AILA" }), false);
  assert.equal(core.isPlainRead({ kind: "action", title: "Read 40 leads and updated 3" }), false);
});

test("feed: 60 rows max, at most 10 per agent, plain reads dropped", () => {
  const rows = (prefix, n, startMin) =>
    Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, kind: "action", state: "done", title: `${prefix} work ${i}`, at: at(startMin + i) }));
  const busy = { id: "crm", persona: "AILA", recent: [...rows("busy", 40, 0), { id: "read1", kind: "brain", state: "done", title: "Brain read by IntelligenceOS", at: at(0) }] };
  const nodes = [busy, ...Array.from({ length: 8 }, (_, k) => ({ id: `p${k}`, persona: `P${k}`, recent: rows(`p${k}-`, 12, 50 + k) }))];
  const feed = net.buildFeed(nodes);
  assert.equal(net.FEED_MAX, 60);
  assert.equal(feed.length, 60);
  const per = {};
  for (const r of feed) per[r.agentId] = (per[r.agentId] || 0) + 1;
  assert.ok(Object.values(per).every((n) => n <= net.FEED_PER_AGENT));
  assert.equal(per.crm, 10, "the busy agent keeps its 10 newest");
  assert.ok(!feed.some((r) => r.id === "read1"));
  // newest first
  for (let i = 1; i < feed.length; i++) assert.ok(Date.parse(feed[i - 1].at) >= Date.parse(feed[i].at));
});

// ---------------------------------------------------------------------------
// Background pull
// ---------------------------------------------------------------------------
const crm = {
  id: "crm",
  name: "ATLAS CRM",
  enabled: true,
  status: "connected",
  baseUrl: "https://crm.example.edu/api/intos/v1",
  manifest: {
    actions: [{ id: "aila_activity", risk: "read", method: "GET", path: "/aila/activity" }],
    agentOwner: { owner: { name: "Owner", email: "owner@crm.example.edu" }, backup: null },
  },
};
const hrms = { id: "hrms", name: "ATLAS HRMS", enabled: true, status: "connected", baseUrl: "https://hr.example.edu/agent-api", superMemoryRunAs: "hr@example.edu", manifest: { actions: [{ id: "mira_activity", risk: "read", method: "GET", path: "/mira/activity" }] } };
const lms = { id: "lms", name: "ATLAS LMS", enabled: true, status: "connected", baseUrl: "https://lms.example.edu/api", manifest: { actions: [{ id: "sage_activity", risk: "read", method: "GET", path: "/sage/activity" }] } };

function pullDeps(mirrors = {}) {
  const store = { ...mirrors };
  const asked = [];
  return {
    asked,
    store,
    deps: {
      now: () => NOW,
      listProjects: async () => [crm, hrms, lms],
      readMirrors: async () => store,
      fetchActivity: async (project, _action, opts) => {
        asked.push({ id: project.id, asEmail: opts.asEmail });
        return { at: new Date(NOW).toISOString(), activities: [], status: null };
      },
      storePull: async (id, r) => {
        store[id] = { ...(store[id] || {}), pull: { at: r.at, error: null } };
      },
    },
  };
}

test("background pull: as the manifest owner, else runs-as; at most every 5 min; skips who can't be asked", async () => {
  const p = pullDeps({ hrms: { pull: { at: at(2) } } }); // HRMS pulled 2 min ago: not due
  const r = await net.backgroundPull(p.deps);
  assert.deepEqual(p.asked, [{ id: "crm", asEmail: "owner@crm.example.edu" }]);
  assert.deepEqual(r.pulled, ["crm"]);
  assert.ok(r.skipped.some((s) => s.projectId === "lms" && /super memory runs as/.test(s.reason)));

  const p2 = pullDeps({ crm: { pull: { at: at(6) } }, hrms: { status: { at: at(5.5) } } });
  await net.backgroundPull(p2.deps);
  assert.deepEqual(p2.asked.map((x) => x.id).sort(), ["crm", "hrms"]);
  assert.equal(p2.asked.find((x) => x.id === "hrms").asEmail, null, "HRMS has no owner: fetchActivity falls back to runs-as");
  assert.equal(net.BACKGROUND_PULL_MS, 5 * 60_000);
});

test("background pull never throws", async () => {
  const r = await net.backgroundPull({ listProjects: async () => { throw new Error("disk"); } });
  assert.deepEqual(r, { pulled: [], skipped: [] });
});

test("fetchActivity: asEmail is named before runs-as and the viewer", async () => {
  const seen = [];
  const fetch = async (_u, opts) => {
    seen.push(opts.headers["X-IntelligenceOS-User"]);
    return { status: 200, headers: {}, contentType: "application/json", body: JSON.stringify({ recent: [], status: { waitingConfirmations: 0 } }) };
  };
  const project = { id: "hrms", baseUrl: "https://hr.example.test/agent-api", keyBox: encryptSecret("k".repeat(24)), superMemoryRunAs: "runas@example.test" };
  const action = { id: "mira_activity", path: "/mira/activity", method: "GET", risk: "read" };
  await net.fetchActivity(project, action, { now: NOW, fetch, viewerEmail: "viewer@example.test", asEmail: "owner@example.test" });
  await net.fetchActivity(project, action, { now: NOW, fetch, viewerEmail: "viewer@example.test" });
  assert.deepEqual(seen, ["owner@example.test", "runas@example.test"]);
});

// ---------------------------------------------------------------------------
// Scheduler housekeeping
// ---------------------------------------------------------------------------
test("stale approvals are reconciled on every tick", async () => {
  const seen = [];
  const n = await sched.expireStaleApprovals({
    now: NOW,
    list: async (_a, q) => (assert.equal(q.status, "waiting_approval"), [{ id: "run_a" }, { id: "run_b" }]),
    reconcile: async (id, now) => {
      seen.push([id, now]);
      if (id === "run_b") throw new Error("gone");
    },
  });
  assert.equal(n, 2);
  assert.deepEqual(seen, [["run_a", NOW], ["run_b", NOW]]);
});

test("housekeeping: expiry, pull and seed each run; a failure in one never stops the others; seed once", async () => {
  delete globalThis.__atlasNetworkSeeded;
  const calls = [];
  const h = await sched.housekeeping({
    now: NOW,
    expire: async () => {
      calls.push("expire");
      throw new Error("boom");
    },
    pull: async () => (calls.push("pull"), { pulled: ["crm"], skipped: [] }),
    seed: async () => (calls.push("seed"), { seeded: ["k"], skipped: [] }),
  });
  assert.deepEqual(calls, ["expire", "pull", "seed"]);
  assert.equal(h.expireError, "boom");
  await sched.housekeeping({ expire: async () => 0, pull: async () => ({}), seed: async () => calls.push("seed again") });
  assert.ok(!calls.includes("seed again"), "seeding runs once per process after success");
  delete globalThis.__atlasNetworkSeeded;
});

test("housekeeping retries the seed while there is no administrator", async () => {
  delete globalThis.__atlasNetworkSeeded;
  let n = 0;
  const seed = async () => (n++, { seeded: [], skipped: [{ key: "*", reason: "no administrator yet" }] });
  await sched.housekeeping({ expire: async () => 0, pull: async () => ({}), seed });
  await sched.housekeeping({ expire: async () => 0, pull: async () => ({}), seed });
  assert.equal(n, 2);
  delete globalThis.__atlasNetworkSeeded;
});

// ---------------------------------------------------------------------------
// Seeds
// ---------------------------------------------------------------------------
test("seed configs are valid agents: daily 07:15 IST briefing + hourly watcher, read-only portal access, no approver by default", () => {
  const cfgs = seeds.seedConfigs();
  const b = agents.prepareConfig(cfgs[seeds.SEED_KEYS.briefing]);
  const w = agents.prepareConfig(cfgs[seeds.SEED_KEYS.watcher]);
  assert.equal(b.name, "Network daily briefing");
  assert.deepEqual([b.trigger.schedule.frequency, b.trigger.schedule.time, b.trigger.schedule.timezone], ["daily", "07:15", "Asia/Kolkata"]);
  assert.equal(w.trigger.schedule.frequency, "hourly");
  for (const c of [b, w]) {
    assert.equal(c.approverId, null, "no Super Admin is set as approver by the seed");
    assert.ok(!c.tools.includes("atlas_project.write"), "read actions only");
    assert.ok(c.tools.includes("atlas_project.read") && c.tools.includes("email.email_owner") && c.tools.includes("notify.notify_owner"));
  }
  assert.match(b.instructions, /aila_brain/);
  assert.match(w.instructions, /48 hours/);
  assert.match(w.instructions, /do not notify/i);
});

test("seeding: as the first admin, enabled, once by fixed key; deleted agents are not re-created", async () => {
  const admin = { id: "local-user", name: "Admin", email: "admin@example.edu", role: "admin" };
  const r1 = await seeds.seedNetworkAgents({ admin });
  assert.deepEqual(r1.seeded.sort(), Object.values(seeds.SEED_KEYS).sort());
  const list = await agents.listAgents(admin);
  const briefing = list.find((a) => a.seedKey === seeds.SEED_KEYS.briefing);
  assert.equal(briefing.status, "active");
  assert.equal(briefing.ownerId, "local-user");
  assert.equal(briefing.config.approverId, null);
  assert.equal(briefing.seedOwnerId, "local-user", "the seed records which admin it ran as");

  const r2 = await seeds.seedNetworkAgents({ admin });
  assert.deepEqual(r2.seeded, []);
  assert.equal((await agents.listAgents(admin)).length, 2);

  await agents.deleteAgent(admin, briefing.id);
  await seeds.seedNetworkAgents({ admin });
  assert.equal((await agents.listAgents(admin)).filter((a) => a.seedKey === seeds.SEED_KEYS.briefing).length, 0);
});

test("seeding: no admin → nothing created, retried later", async () => {
  const r = await seeds.seedNetworkAgents({ admin: null });
  assert.deepEqual(r.seeded, []);
  assert.equal(r.skipped[0].key, "*");
});

test("createAgent with a seedKey returns the existing agent instead of a second one", async () => {
  const admin = { id: "local-user", name: "Admin", role: "admin" };
  const cfg = { name: "Seed twin", description: "", instructions: "x", steps: [{ title: "Report", tool: "report.create_report" }], trigger: { type: "manual" } };
  const a = await agents.createAgent(admin, cfg, { seedKey: "twin" });
  const b = await agents.createAgent(admin, cfg, { seedKey: "twin" });
  assert.equal(a.id, b.id);
  await agents.deleteAgent(admin, a.id);
});

// ---------------------------------------------------------------------------
// Number check
// ---------------------------------------------------------------------------
test("number check: extraction ignores years, dates, times, ordinals and small numbers", () => {
  const figs = nc.extractFigures(
    "1. In 2025 there were 7 cases.\n2) On 18 Dec 2026 at 10:30 IST we had 1,234 leads (45.5%), 3rd week, 12,34,567 total, 5% churn, 2026-12-18T05:00:00Z, #4, 11 pm.",
  );
  assert.deepEqual(figs.map((f) => f.raw), ["1,234", "45.5%", "12,34,567", "5%"]);
});

test("number check: values, grouping, rounding, fractions and computed percentages are supported", () => {
  const tools = [JSON.stringify({ leads: 1234, paid: 617, rate: 0.455, avg: 12.48, total: 1234567 })];
  const r = nc.checkNumbers("1,234 leads; 617 paid (50.0%); avg 12.5; 45.5% rate; 12,34,567 total; 99 unknown; 870 ghosts", tools);
  assert.equal(r.numbersChecked, 8);
  assert.deepEqual(r.unsupported, ["99", "870"]);
  assert.deepEqual(nc.checkNumbers("No figures here, only 3 items.", tools), { numbersChecked: 0, unsupported: [] });
  assert.match(nc.fixInstruction(["99"]), /99/);
  assert.equal(nc.noteLine(1), "Note: 1 figure above could not be traced to the data and may be inaccurate.");
  assert.equal(nc.noteLine(2), "Note: 2 figures above could not be traced to the data and may be inaccurate.");
});

test("verifyNumbers: one re-ask fixes the answer; still unsupported → note; meta recorded", async () => {
  const toolResults = ['{"ok":true,"result":{"count":42}}'];
  const fixed = await (async () => {
    const meta = {};
    const ask = async () => ({ text: "There are 42 open requests." });
    const out = await verifyNumbers("There are 420 open requests.", { messages: [], toolResults, ask, meta });
    return { out, meta };
  })();
  assert.equal(fixed.out, "There are 42 open requests.");
  assert.deepEqual(fixed.meta, { numbersChecked: 1, unsupported: [] });

  let asks = 0;
  const meta = {};
  const out = await verifyNumbers("There are 420 open requests.", { messages: [], toolResults, ask: async () => (asks++, { text: "There are 420 requests." }), meta });
  assert.equal(asks, 1, "re-asked once only");
  assert.match(out, /Note: 1 figure above could not be traced/);
  assert.deepEqual(meta.unsupported, ["420"]);

  const ok = {};
  assert.equal(await verifyNumbers("42 open.", { messages: [], toolResults, ask: async () => assert.fail("no re-ask"), meta: ok }), "42 open.");
  assert.equal(ok.numbersChecked, 1);
});
