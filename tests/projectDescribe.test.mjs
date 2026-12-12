// The run's "Read from project" tool description: with many connected projects
// it must not silently drop the later ones (a 6,000-character cut used to hide
// "ATLAS Web Insight" behind Admissions + HRMS, so a Web Insight agent ran with
// only Admissions actions). Offline: projects are written straight to DATA_DIR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-describe-"));
process.env.CONNECTOR_ENCRYPTION_KEY = "test-master-key-0123456789abcdef";

const { encryptSecret } = await import("../src/lib/security/secretBox.js");
const conn = await import("../src/lib/connectors/projects/projectConnector.js");
const { EXECUTORS } = await import("../src/lib/connectors/index.js");
const { resolveTools } = await import("../src/lib/tools/registry.js");

const long = "x".repeat(250);
const acts = (prefix, n) =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}_action_${i}`, name: `${prefix} action ${i}`, description: long, method: "GET", path: `/a${i}`, risk: "read", params: [] }));
const project = (id, name, actions) => ({
  id, name, baseUrl: `https://${id}.example.test/agent-api`, enabled: true, status: "connected",
  keyBox: encryptSecret("k".repeat(24)), keyLast4: "kkkk", manifest: { actions },
});
await writeFile(
  path.join(process.env.DATA_DIR, "project-connections.json"),
  JSON.stringify({
    projects: [
      project("admissions", "ATLAS Admissions", acts("adm", 30)),
      project("hrms", "ATLAS HRMS", acts("hr", 40)),
      project("web_insight", "ATLAS Web Insight", [{ id: "iris_asset_state", name: "Asset state", description: "Live up/down state", method: "GET", path: "/assets", risk: "read", params: [] }]),
    ],
  }),
);

test("describe: no budget → every project in full (planner)", async () => {
  const t = await conn.describeProjects("read");
  assert.match(t, /iris_asset_state/);
  assert.ok(t.length > 16_000);
});

test("run tool description: a project after big ones is still listed with its actions", async () => {
  const { extra } = await resolveTools(["atlas_project.read"], EXECUTORS, {});
  const d = extra["atlas_project.read"];
  assert.ok(d.length <= conn.RUN_DESCRIBE_BUDGET);
  assert.match(d, /Project "web_insight"/);
  assert.match(d, /iris_asset_state/);
});

test("run tool description: the project the plan names comes first, in full", async () => {
  const { extra } = await resolveTools(["atlas_project.read"], EXECUTORS, { planText: "Read web_insight iris_asset_state" });
  const d = extra["atlas_project.read"];
  assert.ok(d.indexOf('Project "web_insight"') < d.indexOf('Project "admissions"'));
  assert.match(d, /action "iris_asset_state": Asset state — Live up\/down state/);
});

test("planMentions: by id or a distinctive action id", () => {
  const p = { id: "web_insight" };
  assert.equal(conn.planMentions("use web_insight", p), true);
  assert.equal(conn.planMentions("call iris_asset_state", { id: "zz" }, [{ id: "iris_asset_state" }]), true);
  assert.equal(conn.planMentions("nothing here", p, [{ id: "list" }]), false);
});
