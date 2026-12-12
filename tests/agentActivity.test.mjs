// Agent avatars + live activity (docs/AGENT_ACTIVITY.md): the activity ring on
// the project mirror, push/pull status merging, the Agent Network view and the
// NEXUS agents_activity tool. Offline: every I/O is stubbed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-activity-"));

const core = await import("../src/lib/activity/activityCore.js");
const { applyEvent } = await import("../src/lib/connectors/projects/projectEvents.js");
const reg = await import("../src/lib/portals/portalAgents.js");
const net = await import("../src/lib/activity/agentNetwork.js");
const { answerQuestion } = await import("../src/lib/assistant/assistant.js");

const NOW = Date.parse("2026-11-30T06:00:00Z");
const at = (minAgo) => new Date(NOW - minAgo * 60_000).toISOString();
const ev = (activity, status, occurredAt = at(0), id = activity?.id) => ({ id: `d_${id}_${occurredAt}`, event: "agent.activity", occurredAt, origin: "crm", data: { activity, status } });

// ---- Pure rules --------------------------------------------------------------

test("titles are scrubbed: emails, phones, long numbers and PAN never survive", () => {
  const t = core.scrubText("Asked about priya.s@example.com, call +91 98765 43210, app 2700594, PAN ABCDE1234F — 12 leads");
  assert.doesNotMatch(t, /@|98765|2700594|ABCDE1234F/);
  assert.match(t, /12 leads/);
  assert.ok(core.scrubText("x".repeat(500)).length <= 140);
  assert.equal(core.scrubText("Mission ran on 2026-11-30"), "Mission ran on 2026-11-30");
});

test("links: only https on the portal's own origin are kept", () => {
  assert.equal(core.safeLink("/crm-agent?panel=activity", "https://crm.example.edu/api/intos/v1"), "https://crm.example.edu/crm-agent?panel=activity");
  assert.equal(core.safeLink("https://evil.example.com/x", "https://crm.example.edu/api"), null);
  assert.equal(core.safeLink("javascript:alert(1)", "https://crm.example.edu/api"), null);
});

test("applyEvent agent.activity: status, started→done pair by ref, dedupe, no change-log noise", () => {
  let m = applyEvent({}, ev({ id: "a1", kind: "mission", state: "started", title: "Daily follow-up mission", ref: "run1", startedAt: at(5) }, { state: "working", waitingConfirmations: 2 }, at(5)));
  assert.equal(m.activity.length, 1);
  assert.equal(m.status.state, "working");
  assert.equal(m.status.waitingConfirmations, 2);
  assert.equal(m.log.length, 0, "activity is kept out of the agent change log");

  // The same delivery again (id) is ignored.
  m = applyEvent(m, ev({ id: "a1", kind: "mission", state: "started", title: "Daily follow-up mission", ref: "run1", startedAt: at(5) }, null, at(4)));
  assert.equal(m.activity.length, 1);

  // done for the same ref replaces the started row and keeps its start time.
  m = applyEvent(m, ev({ id: "a2", kind: "mission", state: "done", title: "Daily follow-up mission", ref: "run1", count: 14, endedAt: at(1) }, { state: "idle", waitingConfirmations: 0 }, at(1)));
  assert.equal(m.activity.length, 1);
  assert.equal(m.activity[0].state, "done");
  assert.equal(m.activity[0].count, 14);
  assert.equal(m.activity[0].startedAt, at(5));
  assert.ok(m.activity[0].durationMs >= 4 * 60_000);
  assert.equal(m.status.state, "idle");
  assert.equal(core.workingNow(m.activity, NOW).length, 0);
});

test("the ring is bounded to 200, newest first", () => {
  let m = {};
  for (let i = 0; i < 250; i++) m = applyEvent(m, ev({ id: `x${i}`, kind: "ask", state: "done", title: "Answered a question", endedAt: new Date(NOW - (250 - i) * 1000).toISOString() }, null));
  assert.equal(m.activity.length, core.RING_MAX);
  assert.equal(m.activity[0].id, "x249");
});

test("status merge: the newer of push and pull wins", () => {
  const push = core.slimStatus({ state: "working" }, { at: at(1), source: "push" });
  const pull = core.slimStatus({ state: "idle" }, { at: at(3), source: "pull" });
  assert.equal(core.mergeStatus(push, pull).source, "push");
  const laterPull = core.slimStatus({ state: "waiting", waitingConfirmations: 1 }, { at: at(0), source: "pull" });
  assert.equal(core.mergeStatus(push, laterPull).state, "waiting");
  assert.equal(core.mergeStatus(null, push), push);
});

test("effective state: unreachable after a failed pull, working only while fresh", () => {
  assert.equal(core.effectiveState({ pull: { at: at(0), error: "HTTP 502" }, status: { state: "working", at: at(2) } }, NOW), "unreachable");
  assert.equal(core.effectiveState({ status: { state: "working", at: at(40) } }, NOW), "idle");
  assert.equal(core.effectiveState({ status: { state: "idle", at: at(0), waitingConfirmations: 3 } }, NOW), "waiting");
  assert.equal(core.effectiveState({ activity: [{ id: "s", kind: "brain", state: "started", at: at(2) }] }, NOW), "working");
});

// ---- Registry + avatars ------------------------------------------------------

test("registry: every agent has an avatar file, role, colour and activity action", () => {
  const all = [reg.SUPER_AGENT, ...reg.PORTAL_AGENTS];
  assert.equal(all.length, reg.PORTAL_AGENTS.length + 1);
  assert.equal(reg.PORTAL_AGENTS.length, 10);
  for (const a of all) {
    const name = a.persona || a.name;
    assert.equal(a.avatar, `/agents/${name.toLowerCase()}.svg`, name);
    assert.ok(existsSync(path.join("public", a.avatar)), `${a.avatar} exists`);
    assert.match(readFileSync(path.join("public", a.avatar), "utf8"), /<svg/);
    assert.match(a.color, /^#[0-9a-f]{6}$/i);
    assert.match(a.role, / · /);
  }
  for (const p of reg.PORTAL_AGENTS) {
    assert.equal(p.activityAction, `${p.persona.toLowerCase()}_activity`);
    assert.equal(reg.portalAgentFor({ name: "x", actions: [{ id: p.activityAction }] }), p);
  }
  assert.equal(reg.SUPER_AGENT.color, "#4f46e5");
  assert.equal(reg.getPortalAgent("crm").role, "Lead Assistant · CRM");
});

// ---- Network view ------------------------------------------------------------

const crm = {
  id: "crm",
  name: "ATLAS CRM",
  enabled: true,
  status: "connected",
  baseUrl: "https://crm.example.edu/api/intos/v1",
  manifest: { actions: [{ id: "ask_aila", risk: "read", method: "POST", path: "/aila/ask" }, { id: "aila_activity", risk: "read", method: "GET", path: "/aila/activity" }] },
};
const hrms = { id: "hrms", name: "ATLAS HRMS", enabled: true, status: "connected", baseUrl: "https://hr.example.edu/agent-api", manifest: { actions: [{ id: "mira_activity", risk: "read", method: "GET", path: "/mira/activity" }] } };

function stubDeps({ mirrors = {}, pull, runs = [] } = {}) {
  const store = { ...mirrors };
  const calls = { fetch: 0 };
  return {
    calls,
    store,
    deps: {
      now: () => NOW,
      budgetMs: 200,
      listProjects: async () => [crm, hrms],
      readMirrors: async () => store,
      readSuperMemory: async () => ({ builtAt: at(60), portals: { crm: { status: "ok", fetchedAt: at(60), portalBuiltAt: at(120) } } }),
      listRuns: async () => runs,
      fetchActivity: async (project) => {
        calls.fetch += 1;
        return pull ? pull(project) : { at: new Date(NOW).toISOString(), error: "HTTP 502" };
      },
      storePull: async (id, r) => {
        const cur = { ...(store[id] || {}) };
        cur.pull = { at: r.at, error: r.error || null };
        if (!r.error) {
          cur.activity = core.addActivities(cur.activity || [], r.activities || [], { baseUrl: r.baseUrl });
          cur.status = core.mergeStatus(cur.status || null, r.status);
          if (r.today) cur.today = { ...r.today, at: r.at };
        }
        store[id] = cur;
      },
    },
  };
}

test("network: shape, pull when stale, unreachable recorded, unconnected agents greyed, NEXUS from runs", async () => {
  const { deps, calls } = stubDeps({
    mirrors: { hrms: { status: { state: "working", at: at(0.2), waitingConfirmations: 0, workingNow: [] }, activity: [{ id: "h1", kind: "ask", state: "done", title: "Answered an HR admin", at: at(0.2) }] } },
    pull: (p) =>
      p.id === "crm"
        ? {
            at: new Date(NOW).toISOString(),
            baseUrl: p.baseUrl,
            activities: [core.slimActivity({ id: "c1", kind: "proposal", state: "waiting", title: "Prepared a stage change for 12 leads", endedAt: at(1) })],
            status: core.slimStatus({ state: "waiting", waitingConfirmations: 3, confirmUrl: "/crm-agent?panel=activity" }, { at: new Date(NOW).toISOString(), source: "pull", baseUrl: p.baseUrl }),
            today: { asks: 9, proposals: 3, actions: 1, missions: 0, failures: 0 },
          }
        : { at: new Date(NOW).toISOString(), error: "HTTP 502" },
    runs: [{ id: "run_aaaaaaaaaaaa", agentName: "Morning report", status: "running", createdAt: at(1), startedAt: at(1) }],
  });
  const n = await net.buildNetwork({ actor: { id: "u1", role: "admin" } }, deps);
  assert.equal(calls.fetch, 1, "HRMS was pushed 12 s ago: only the stale CRM is pulled");
  assert.equal(n.agents.length, 10);
  const aila = n.agents.find((a) => a.persona === "AILA");
  assert.equal(aila.state, "waiting");
  assert.equal(aila.waitingConfirmations, 3);
  assert.equal(aila.confirmUrl, "https://crm.example.edu/crm-agent?panel=activity");
  assert.equal(aila.portalUrl, "https://crm.example.edu");
  assert.equal(aila.today.asks, 9);
  assert.equal(aila.memory.portalBuiltAt, at(120));
  assert.equal(aila.avatar, "/agents/aila.svg");
  const mira = n.agents.find((a) => a.persona === "MIRA");
  assert.equal(mira.state, "working");
  const voya = n.agents.find((a) => a.persona === "VOYA");
  assert.equal(voya.connected, false);
  assert.equal(voya.state, "offline");
  assert.equal(n.nexus.state, "working");
  assert.equal(n.nexus.workingNow.length, 1);
  assert.ok(n.feed.length >= 3 && n.feed[0].at >= n.feed.at(-1).at);
  assert.equal(n.counts.connected, 2);

  // A failing portal is recorded as unreachable, and a fresh pull is not repeated within 60 s.
  const bad = stubDeps({ pull: () => ({ at: new Date(NOW).toISOString(), error: "Timed out after 8s" }) });
  const n1 = await net.buildNetwork({ actor: { id: "u1", role: "admin" } }, bad.deps);
  assert.equal(n1.agents.find((a) => a.persona === "AILA").state, "unreachable");
  await net.buildNetwork({ actor: { id: "u1", role: "admin" } }, bad.deps);
  assert.equal(bad.calls.fetch, 2, "one pull per stale project, then cached (CRM + HRMS once each)");
});

test("network: renamed KAIRO (by host) and renamed ARYA (by stored id) are recognised as connected", async () => {
  // Reproduces the reported bug: both plugins connect fine but were renamed away
  // from their keyword and their manifests carry no branded `<agent>_*` action ids.
  const kairo = {
    id: "placements", name: "Placements Portal", enabled: true, status: "connected",
    baseUrl: "https://uat-careerconnect.atlasskilltech.app/api/intos/v1", // preset host → recognised
    manifest: { actions: [{ id: "list_drives", risk: "read", method: "GET", path: "/drives" }] },
  };
  const arya = {
    id: "adm", name: "Admission Enquiry Bot", enabled: true, status: "connected",
    portalAgentId: "admissions", // stable id stored at connect time → recognised
    baseUrl: "https://admissions.custom-host.example/agent-api",
    manifest: { actions: [{ id: "list_applications", risk: "read", method: "GET", path: "/apps" }] },
  };
  const deps = {
    now: () => NOW, budgetMs: 50,
    listProjects: async () => [kairo, arya],
    readMirrors: async () => ({}),
    readSuperMemory: async () => null,
    listRuns: async () => [],
    fetchActivity: async () => ({ at: new Date(NOW).toISOString(), error: "no activity action" }),
    storePull: async () => {},
  };
  const n = await net.buildNetwork({ actor: { id: "u1", role: "admin" } }, deps);
  const k = n.agents.find((a) => a.persona === "KAIRO");
  const a = n.agents.find((a) => a.persona === "ARYA");
  assert.equal(k.connected, true, "KAIRO recognised via preset host");
  assert.equal(k.projectId, "placements");
  assert.equal(a.connected, true, "ARYA recognised via stored portalAgentId");
  assert.equal(a.projectId, "adm");
  // Agents with no connected project stay offline — nothing is hardcoded connected.
  assert.equal(n.agents.find((x) => x.persona === "AILA").connected, false);
  assert.equal(n.counts.connected, 2);
});

test("agents_activity tool output is bounded and carries no emails or phone numbers", async () => {
  const ring = Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, kind: "ask", state: "done", title: `Answered a.counsellor${i}@atlas.edu on 9876543210`, at: at(i) }));
  const { deps } = stubDeps({ mirrors: { crm: { pull: { at: at(0), error: null }, status: { state: "idle", at: at(0) }, activity: ring } } });
  const n = await net.buildNetwork({ actor: { id: "u1", role: "admin" } }, deps);
  const out = net.summarizeForTool(n);
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /@atlas\.edu|9876543210/);
  assert.ok(text.length < 8_000);
  assert.equal(out.agents.length, 11);
  for (const a of out.agents) assert.ok(a.recent.length <= 5 && a.workingNow.length <= 3);
  assert.equal(net.summarizeForTool(n, { persona: "aila" }).agents.length, 1);
});

test("NEXUS offers agents_activity and answers from it", async () => {
  const replies = [
    { text: "", toolCalls: [{ id: "t1", name: "agents_activity", arguments: { persona: "AILA" } }] },
    { text: "AILA has 3 proposals waiting for you.", toolCalls: [] },
  ];
  const seen = { tools: null, asked: null, messages: null };
  const r = await answerQuestion(
    { message: "What are my agents doing right now?", mode: "ask", actor: { id: "u1" } },
    {
      describe: async () => "",
      readParameters: () => null,
      activity: async (_actor, args) => {
        seen.asked = args;
        return { agents: [{ persona: "AILA", state: "waiting", waitingConfirmations: 3 }] };
      },
      callModel: async (_m, opts) => {
        seen.tools ??= opts.tools.map((t) => t.name);
        seen.messages = opts.messages;
        return { model: "m", usage: {}, ...replies.shift() };
      },
    },
  );
  assert.deepEqual(seen.tools, ["agents_activity"]);
  assert.match(seen.messages[0].content, /AGENT ACTIVITY/);
  assert.deepEqual(seen.asked, { persona: "AILA" });
  assert.match(seen.messages.at(-1).content, /waitingConfirmations/);
  assert.match(r.answer, /3 proposals/);
});

test("network: a portal that only returns the run-as account's own activity is flagged (scope own)", async () => {
  const { storePull, readMirrors } = await import("../src/lib/connectors/projects/projectEvents.js");
  assert.equal(net.activityScope("own"), "own");
  assert.equal(net.activityScope("org"), "org");
  assert.equal(net.activityScope("everyone"), null);

  // storePull keeps the scope, and a failed pull keeps the last known one.
  await storePull("intl", { at: at(2), baseUrl: "https://intl.example.edu/api/intos/v1", scope: "own", activities: [], status: null, today: null });
  assert.equal((await readMirrors()).intl.pull.scope, "own");
  await storePull("intl", { at: at(1), error: "HTTP 502" });
  assert.equal((await readMirrors()).intl.pull.scope, "own");
  await storePull("intl", { at: at(0), baseUrl: "https://intl.example.edu/api/intos/v1", scope: "org", activities: [], status: null, today: null });
  assert.equal((await readMirrors()).intl.pull.scope, "org");

  const intl = { id: "intl", name: "ATLAS International", enabled: true, status: "connected", baseUrl: "https://intl.example.edu/api/intos/v1", manifest: { actions: [{ id: "voya_activity", risk: "read", method: "GET", path: "/activity" }] } };
  const deps = {
    now: () => NOW, budgetMs: 200,
    listProjects: async () => [intl],
    readMirrors: async () => ({ intl: { pull: { at: at(0.1), error: null, scope: "own" } } }),
    readSuperMemory: async () => null,
    listRuns: async () => [],
  };
  const n = await net.buildNetwork({ actor: { id: "u1", role: "admin" } }, deps);
  const voya = n.agents.find((a) => a.persona === "VOYA");
  assert.equal(voya.connected, true);
  assert.equal(voya.state, "idle");
  assert.equal(voya.activityScope, "own");
  assert.match(net.summarizeForTool(n, { persona: "VOYA" }).agents[0].note, /runs as/);
  assert.equal(n.agents.find((a) => a.persona === "AILA").activityScope ?? null, null);
});

test("network: a stored manifest without the activity action is re-read once, then used", async () => {
  const stale = {
    id: "wi", name: "ATLAS Web Insight", enabled: true, status: "connected", portalAgentId: "web_insight",
    baseUrl: "https://webinsight.example.edu/api/agent-api",
    manifest: { actions: [{ id: "overview", risk: "read", method: "GET", path: "/overview" }] },
  };
  const fresh = { ...stale, manifest: { fetchedAt: new Date(NOW).toISOString(), actions: [...stale.manifest.actions, { id: "iris_activity", risk: "read", method: "GET", path: "/iris/activity" }] } };
  let refreshed = 0;
  const deps = {
    now: () => NOW, budgetMs: 200,
    listProjects: async () => [stale],
    readMirrors: async () => ({}),
    readSuperMemory: async () => null,
    listRuns: async () => [],
    refreshManifest: async (id) => (refreshed++, id === "wi" ? fresh : null),
    fetchActivity: async () => ({ at: new Date(NOW).toISOString(), status: { state: "idle" }, activity: [] }),
    storePull: async () => {},
  };
  const n = await net.buildNetwork({ actor: { id: "u1", role: "admin" } }, deps);
  const iris = n.agents.find((a) => a.persona === "IRIS");
  assert.equal(refreshed, 1);
  assert.equal(iris.supportsActivity, true, "the freshly read manifest lists iris_activity: no warning");
  await net.buildNetwork({ actor: { id: "u1", role: "admin" } }, deps);
  assert.equal(refreshed, 1, "not re-read again within MANIFEST_RETRY_MS");
});

test("network: a key with none of the agent's actions is reported as a key problem", () => {
  const agent = reg.PORTAL_AGENTS.find((a) => a.id === "web_insight");
  const node = net.portalNode(agent, { id: "wi", enabled: true, status: "connected", manifest: { actions: [{ id: "overview" }] } }, null, null, NOW);
  assert.equal(node.supportsActivity, false);
  assert.equal(node.agentActionsMissing, true);
});
