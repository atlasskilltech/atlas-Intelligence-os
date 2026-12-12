// Agent Network activity pull (fetchActivity): a 403 for the "super memory
// runs as" person falls back to the key alone (org view), and a refused pull
// carries the portal's own reason. Offline: the HTTP call is stubbed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-pull-"));
process.env.CONNECTOR_ENCRYPTION_KEY = "test-master-key-0123456789abcdef";

const { encryptSecret } = await import("../src/lib/security/secretBox.js");
const { fetchActivity } = await import("../src/lib/activity/agentNetwork.js");

const NOW = Date.parse("2026-12-12T10:00:00Z");
const ACTION = { id: "mira_activity", path: "/mira/activity", method: "GET", risk: "read" };
const project = (runAs) => ({
  id: "hrms",
  baseUrl: "https://hr.example.test/agent-api",
  keyBox: encryptSecret("k".repeat(24)),
  ...(runAs ? { superMemoryRunAs: runAs } : {}),
});
const json = (status, body) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const OK = { status: { state: "idle", workingNow: [], waitingConfirmations: 0 }, today: { asks: 2 }, recent: [] };
const stub = (answers) => {
  const seen = [];
  const fetch = async (_url, opts) => {
    seen.push(opts.headers["X-IntelligenceOS-User"] || null);
    return answers[seen.length - 1];
  };
  return { fetch, seen };
};

test("pull: runs-as refused (403) → retries with the key alone and succeeds", async () => {
  const s = stub([json(403, { error: "No active ATLAS HRMS account uses the e-mail x@y.z", code: "USER_UNKNOWN" }), json(200, OK)]);
  const r = await fetchActivity(project("x@y.z"), ACTION, { now: NOW, fetch: s.fetch });
  assert.deepEqual(s.seen, ["x@y.z", null]);
  assert.equal(r.error, undefined);
  assert.equal(r.scope, null);
  assert.ok(r.status);
});

test("pull: both refused → error carries the portal's reasons", async () => {
  const s = stub([json(403, { error: "No active account" }), json(403, { error: "Scope missing" })]);
  const r = await fetchActivity(project("x@y.z"), ACTION, { now: NOW, fetch: s.fetch });
  assert.equal(s.seen.length, 2);
  assert.match(r.error, /^HTTP 403: No active account \(with the key alone: HTTP 403 — Scope missing\)/);
});

test("pull: no runs-as → no retry, reason kept", async () => {
  const s = stub([json(403, { error: "This key does not allow it" })]);
  const r = await fetchActivity(project(null), ACTION, { now: NOW, fetch: s.fetch });
  assert.equal(s.seen.length, 1);
  assert.equal(r.error, "HTTP 403: This key does not allow it");
});

test("pull: success with runs-as → single call", async () => {
  const s = stub([json(200, { ...OK, scope: "own" })]);
  const r = await fetchActivity(project("x@y.z"), ACTION, { now: NOW, fetch: s.fetch });
  assert.equal(s.seen.length, 1);
  assert.equal(r.scope, "own");
});
