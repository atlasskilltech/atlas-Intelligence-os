// Portal brain health (src/lib/connectors/projects/brainHealth.js): reads each
// connected portal's *_brain and *_automation_advice READ actions and reports
// healthy / stale / building / error / no_brain, plus the open recommendations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-bh-"));
const { brainHealth, summarise, STALE_HOURS } = await import("../src/lib/connectors/projects/brainHealth.js");

const NOW = Date.parse("2026-11-29T06:00:00Z");
const hoursAgo = (h) => new Date(NOW - h * 3600000).toISOString();
const proj = (id, actions, extra = {}) => ({ id, name: id.toUpperCase(), enabled: true, status: "connected", manifest: { actions }, ...extra });
const A = (id) => ({ id, risk: "read", method: "GET", path: "/" + id, params: [] });

test("summarise: healthy brain with observations and open advice", () => {
  const r = summarise({ id: "crm", name: "CRM" },
    { data: { builtAt: hoursAgo(5), stale: false, observations: [{ severity: "high", title: "142 leads not opened" }, { severity: "medium", title: "x" }], gaps: [] } },
    { data: { autoDraft: false, recommendations: [{ id: "library:a", title: "A", state: "new", evidence: "142" }, { id: "x", title: "B", state: "live" }] } },
    { now: NOW });
  assert.equal(r.verdict, "healthy");
  assert.equal(r.brain.observations, 2);
  assert.deepEqual(r.brain.high, ["142 leads not opened"]);
  assert.equal(r.advice.open, 1);
  assert.equal(r.advice.top[0].id, "library:a");
});

test("summarise: stale by age when the portal sends no stale flag", () => {
  const r = summarise({ id: "x", name: "X" }, { data: { builtAt: hoursAgo(STALE_HOURS + 4), observations: [] } }, null, { now: NOW });
  assert.equal(r.verdict, "stale");
  assert.match(r.note, /nightly rebuild/);
  assert.match(r.note, /No automation advice action/);
});

test("summarise: error, building, and no brain action", () => {
  assert.equal(summarise({ id: "e" }, { error: "HTTP 500" }, null, { now: NOW }).verdict, "error");
  assert.equal(summarise({ id: "b" }, { data: { builtAt: null, building: true } }, null, { now: NOW }).verdict, "building");
  assert.equal(summarise({ id: "n" }, null, { data: { recommendations: [] } }, { now: NOW }).verdict, "no_brain");
});

test("brainHealth: asks only read *_brain / *_automation_advice on connected agent portals", async () => {
  const calls = [];
  const deps = {
    listProjects: async () => [
      proj("crm", [A("aila_brain"), A("aila_automation_advice"), { id: "ask_aila", risk: "write" }]),
      proj("intl", [A("voya_brain")]),
      proj("other", [A("list_courses")]),
      proj("off", [A("kairo_brain")], { enabled: false }),
      proj("down", [A("kairo_brain")], { status: "error" }),
    ],
    callAction: async ({ projectId, actionId, tool }) => {
      calls.push(projectId + ":" + actionId + ":" + tool);
      if (actionId === "voya_brain") throw new Error("VOYA returned HTTP 502.");
      if (actionId.endsWith("_brain")) return { data: { builtAt: hoursAgo(2), stale: false, observations: [] } };
      return { data: { recommendations: [{ id: "mission:w", title: "W", state: "new", evidence: "9" }] } };
    },
  };
  const h = await brainHealth({ now: NOW, deps });
  assert.deepEqual(calls.sort(), ["crm:aila_automation_advice:read", "crm:aila_brain:read", "intl:voya_brain:read"]);
  assert.equal(h.portals.length, 2);
  assert.equal(h.portals.find((p) => p.projectId === "crm").verdict, "healthy");
  assert.equal(h.portals.find((p) => p.projectId === "intl").verdict, "error");
  assert.equal(h.allHealthy, false);
  assert.equal(h.counts.healthy, 1);
});

test("summarise: names the portal's agent from the whole project", () => {
  const r = summarise({ id: "ch", name: "Corporate Hustle", baseUrl: "https://careerconnect.atlasskilltech.app/api/intos/v1" }, null, null, { now: NOW });
  assert.equal(r.agentId, "career_services");
});

test("each row names its portal agent from the project, not just the name", () => {
  // A renamed plugin ("Corporate Hustle") still finds KAIRO through its brain action.
  const renamed = summarise({ id: "cs", name: "Corporate Hustle", manifest: { actions: [{ id: "kairo_brain", risk: "read" }] } }, null, null, { now: NOW });
  assert.equal(renamed.agentId, "career_services");
  // A misspelt name with a stored portalAgentId still finds VOYA.
  assert.equal(summarise({ id: "i", name: "ATLAS Internation", portalAgentId: "international" }, null, null, { now: NOW }).agentId, "international");
  assert.equal(summarise({ id: "x", name: "Something else" }, null, null, { now: NOW }).agentId, null);
});
