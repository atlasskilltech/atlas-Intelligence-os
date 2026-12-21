// Plugins → Automations: richer agent records, change/delete tracking and the
// cross-portal list (live, disabled, draft, deleted) with its CSV.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-automations-"));

const { applyEvent, slimAgent, slimPerson } = await import("../src/lib/connectors/projects/projectEvents.js");
const { automationRow, automationState, automationsCsv } = await import("../src/lib/connectors/projects/automations.js");

const T = (min) => new Date(Date.UTC(2026, 11, 21, 12, min)).toISOString();
const ev = (event, data, min, origin = "project") => ({ id: `${event}-${min}`, event, origin, occurredAt: T(min), data });
const a = (id, extra = {}) => ({ id, kind: "automation", name: `Auto ${id}`, active: true, status: "active", ...extra });

test("slimAgent keeps created/updated details only when the portal sends them", () => {
  const plain = slimAgent(a("x"));
  assert.equal("createdAt" in plain, false);
  assert.equal("createdBy" in plain, false);
  const rich = slimAgent(a("y", { createdAt: "2026-12-01T10:00:00+05:30", createdBy: "Komal@Atlasuniversity.edu.in", updatedBy: { name: "Priya", email: "p@x.in" }, trigger: "schedule", runCount: "12", url: "javascript:alert(1)", details: { Audience: "Counsellors", bad: { x: 1 } } }));
  assert.equal(rich.createdAt, "2026-12-01T04:30:00.000Z");
  assert.deepEqual(rich.createdBy, { name: "", email: "komal@atlasuniversity.edu.in" });
  assert.deepEqual(rich.updatedBy, { name: "Priya", email: "p@x.in" });
  assert.equal(rich.runCount, 12);
  assert.equal(rich.url, undefined);
  assert.deepEqual(rich.details, { Audience: "Counsellors" });
  assert.equal(slimPerson(""), null);
  // Older portal field names still fill the columns.
  const old = slimAgent(a("z", { triggers: ["call.scored"], executionCount: 7, links: { crm: "https://crm.example/automations/z/builder" } }));
  assert.equal(old.trigger, "event: call.scored");
  assert.equal(old.runCount, 7);
  assert.equal(old.url, "https://crm.example/automations/z/builder");
});

test("events track first seen, created, last change and deletions", () => {
  let m = applyEvent({}, ev("agents.snapshot", { agents: [a("a1"), a("a2", { active: false, status: "paused" })] }, 1));
  assert.equal(m.meta.a1.firstSeenAt, T(1));
  m = applyEvent(m, ev("agent.created", { agent: a("a3", { status: "draft", active: false }) }, 2, "intos"));
  assert.equal(m.meta.a3.createdEventAt, T(2));
  assert.equal(m.meta.a3.createdOrigin, "intos");
  m = applyEvent(m, ev("agent.deactivated", { agent: a("a1", { active: false, status: "inactive" }) }, 3));
  assert.equal(m.meta.a1.lastChange, "agent.deactivated");
  assert.equal(m.meta.a1.changes, 1);
  m = applyEvent(m, ev("agent.run.completed", { agent: a("a2", { active: false }), run: { status: "failed", error: "x" } }, 4));
  assert.equal(m.meta.a2.runsSeen, 1);
  assert.equal(m.meta.a2.failedRuns, 1);
  // Delete with only an id: the last known name is kept.
  m = applyEvent(m, ev("agent.deleted", { agent: { id: "a2" } }, 5));
  assert.equal(m.agents.a2, undefined);
  assert.equal(m.deleted.a2.name, "Auto a2");
  assert.equal(m.deleted.a2.deletedAt, T(5));
  // A snapshot without a3 marks it deleted; a1 stays.
  m = applyEvent(m, ev("agents.snapshot", { agents: [a("a1", { active: false })] }, 6));
  assert.equal(m.deleted.a3.deletedVia, "snapshot");
  assert.deepEqual(Object.keys(m.agents), ["a1"]);
  // It comes back → no longer deleted.
  m = applyEvent(m, ev("agent.activated", { agent: a("a3") }, 7));
  assert.equal(m.deleted.a3, undefined);
  assert.ok(m.meta.a3);
});

test("rows: state, created fallback to the created event, CSV escaping", () => {
  assert.equal(automationState({ active: true }), "live");
  assert.equal(automationState({ active: false, status: "Draft" }), "draft");
  assert.equal(automationState({ active: false, status: "paused" }), "disabled");
  assert.equal(automationState({ active: true }, { deleted: true }), "deleted");

  let m = applyEvent({}, ev("agent.created", { agent: a("w1", { owner: { name: "Komal", email: "k@x.in" } }) }, 2));
  const project = { id: "crm", name: "ATLAS CRM", manifest: { actions: [] } };
  const r = automationRow(project, m.agents.w1, m);
  assert.equal(r.state, "live");
  assert.equal(r.createdAt, T(2));
  assert.equal(r.createdAtSource, "event");
  assert.equal(r.owner.name, "Komal");
  const csv = automationsCsv([{ ...r, name: "=SUM(1)", description: 'say "hi", ok' }]);
  assert.ok(csv.startsWith("\uFEFFPortal,"));
  assert.ok(csv.includes("'=SUM(1)"));
  assert.ok(csv.includes('"say ""hi"", ok"'));
});
