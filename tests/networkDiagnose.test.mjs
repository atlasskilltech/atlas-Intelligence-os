import test from "node:test";
import assert from "node:assert/strict";
import { PORTAL_AGENTS } from "../src/lib/portals/portalAgents.js";
import { activityHint, diagnoseAgent, exitCode } from "../src/lib/activity/networkDiagnose.js";

const sage = PORTAL_AGENTS.find((a) => a.persona === "SAGE");
const ids = [sage.askAction, sage.brainAction, sage.activityAction, sage.memoryAction];
const project = { baseUrl: "https://uat-learnx.atlasskilltech.app/agent-api", enabled: true, status: "connected", manifest: { events: { register: "/connect" } }, events: { registered: true } };

test("network check: not connected → offline with the connect step", () => {
  const r = diagnoseAgent(sage, { project: null });
  assert.equal(r.verdict, "offline");
  assert.match(r.fixes[0], /Connect project/);
});

test("network check: healthy agent is ok", () => {
  const r = diagnoseAgent(sage, { project, manifest: { ok: true, actionIds: ids }, activity: { ok: true } });
  assert.equal(r.verdict, "ok");
  assert.equal(r.fixes.length, 0);
});

test("network check: a failed activity pull (what shows UNREACHABLE) fails with a fix", () => {
  const r = diagnoseAgent(sage, { project: { ...project, superMemoryRunAs: "x@atlas.edu" }, manifest: { ok: true, actionIds: ids }, activity: { ok: false, error: "HTTP 403" } });
  assert.equal(r.verdict, "fail");
  assert.match(r.fixes.join(" "), /x@atlas\.edu/);
});

test("network check: missing actions and unregistered sync warn; manifest error fails", () => {
  const w = diagnoseAgent(sage, { project: { ...project, events: { registered: false } }, manifest: { ok: true, actionIds: [sage.askAction] } });
  assert.equal(w.verdict, "warn");
  const f = diagnoseAgent(sage, { project, manifest: { ok: false, error: "The project rejected this key." } });
  assert.equal(f.verdict, "fail");
});

test("network check: hints and exit code", () => {
  assert.match(activityHint("HTTP 401"), /new key/);
  assert.match(activityHint("HTTP 404", { persona: "SAGE" }), /deploy/i);
  assert.match(activityHint("getaddrinfo ENOTFOUND x"), /resolve/);
  assert.equal(exitCode([{ verdict: "ok" }, { verdict: "warn" }]), 0);
  assert.equal(exitCode([{ verdict: "ok" }, { verdict: "offline" }]), 2);
  assert.equal(exitCode([{ verdict: "fail" }, { verdict: "offline" }]), 1);
});
