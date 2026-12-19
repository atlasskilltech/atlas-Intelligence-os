// ATLAS Web Insight only: what its key allows is read AS the admin, so the
// change actions it offers only to a named user (Full access) are listed.
// Every other project is still read with the key only. Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-manifest-as-"));
process.env.INTERNAL_ALLOWED_HOSTS = "127.0.0.1";
process.env.CONNECTOR_ENCRYPTION_KEY = "test-master-key-0123456789abcdef";

const repo = await import("../src/lib/connectors/projects/projectRepo.js");

const READ = { id: "search_tasks", name: "Search tasks", method: "GET", path: "/tasks", risk: "read" };
const WRITE = { id: "create_task", name: "Create task", method: "POST", path: "/tasks", risk: "write", params: [{ name: "title", required: true }] };
const seen = [];

// Like Web Insight: no user → read actions only; a known user → read + write; an unknown user → 403.
const server = http.createServer((req, res) => {
  const user = req.headers["x-intelligenceos-user"] || null;
  seen.push(user);
  if (user && user !== "admin@example.edu") {
    res.writeHead(403, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: `${user} is not an active user.` }));
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      spec: "atlas-agent-api/1",
      project: { name: "Web Insight" },
      key: { name: "IOS", access: "Full access (all areas)" },
      actions: user ? [READ, WRITE] : [READ],
    }),
  );
});
let base;
before(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/api/agent-api`;
});
after(() => server.close());

test("read as the admin: change actions are listed and the person is recorded", async () => {
  const m = await repo.fetchManifestAs(base, "atl_key_0123456789abcdef", "Admin@Example.edu");
  assert.deepEqual(m.actions.map((a) => a.id), ["search_tasks", "create_task"]);
  assert.equal(m.checkedAs, "admin@example.edu");
  assert.equal(seen.at(-1), "admin@example.edu");
});

test("a person the portal refuses, or no email: falls back to the key-only list", async () => {
  const refused = await repo.fetchManifestAs(base, "atl_key_0123456789abcdef", "someone@else.edu");
  assert.deepEqual(refused.actions.map((a) => a.id), ["search_tasks"]);
  assert.equal(refused.checkedAs, null);
  const none = await repo.fetchManifestAs(base, "atl_key_0123456789abcdef", "");
  assert.deepEqual(none.actions.map((a) => a.id), ["search_tasks"]);
  assert.equal(none.checkedAs, null);
});

test("connect stores the manifest read as the connecting admin", async () => {
  const admin = { id: "a1", name: "Admin", role: "admin", email: "admin@example.edu" };
  const p = await repo.connectProject(admin, { name: "Web Insight", baseUrl: base, key: "atl_key_0123456789abcdef" });
  assert.deepEqual(p.manifest.actions.map((a) => a.id), ["search_tasks", "create_task"]);
  assert.equal(p.manifest.checkedAs, "admin@example.edu");
  // A system refresh keeps reading as that admin, so the change actions stay listed.
  const r = await repo.refreshManifest(p.id);
  assert.deepEqual(r.manifest.actions.map((a) => a.id), ["search_tasks", "create_task"]);
});

test("only ATLAS Web Insight is read as the admin; other projects are read with the key only, as before", async () => {
  const admin = { id: "a1", name: "Admin", role: "admin", email: "admin@example.edu" };
  assert.equal(repo.isWebInsightProject({ name: "ATLAS Web Insight", baseUrl: base }), true);
  assert.equal(repo.isWebInsightProject({ name: "x", baseUrl: "https://webinsight.atlasskilltech.app/api/agent-api" }), true);
  assert.equal(repo.isWebInsightProject({ name: "ATLAS Procurement", baseUrl: base }), false);
  const other = await repo.connectProject(admin, { name: "ATLAS Procurement", baseUrl: `${base}/other`, key: "atl_key_0123456789abcdef" });
  assert.equal(seen.at(-1), null, "no person named for another project");
  assert.deepEqual(other.manifest.actions.map((a) => a.id), ["search_tasks"]);
  assert.equal(other.manifest.checkedAs, undefined);
  await repo.syncProject(admin, other.id);
  assert.equal(seen.at(-1), null, "re-check of another project names no person");
});
