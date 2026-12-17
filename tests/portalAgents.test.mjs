// ATLAS portal agents registry: presets, persona matching, prompt wiring, suggestions.
import { test } from "node:test";
import assert from "node:assert/strict";

const reg = await import("../src/lib/portals/portalAgents.js");
const { plannerSystemPrompt } = await import("../src/lib/planner/prompts.js");
const { PROMPT_SUGGESTIONS } = await import("../src/components/agents/suggestions.js");

const PERSONAS = { crm: "AILA", career_services: "KAIRO", international: "VOYA", dashboard: "NOVA", hrms: "MIRA", learnx: "SAGE", admissions: "ARYA", procurement: "ORIN", web_insight: "IRIS", research: "LYRA", techtrack: "TARA" };

test("registry: eleven portal agents, unique ids and actions, ask_/_brain naming", () => {
  assert.equal(reg.PORTAL_AGENTS.length, 11);
  const ids = new Set();
  const actions = new Set();
  for (const p of reg.PORTAL_AGENTS) {
    assert.equal(PERSONAS[p.id], p.persona, p.id);
    const slug = p.persona.toLowerCase();
    assert.equal(p.askAction, `ask_${slug}`);
    assert.equal(p.brainAction, `${slug}_brain`);
    assert.ok(!ids.has(p.id));
    ids.add(p.id);
    for (const a of [p.askAction, p.brainAction]) {
      assert.ok(!actions.has(a));
      actions.add(a);
    }
    assert.ok(p.focus && p.portal.startsWith("ATLAS "));
  }
});

test("presets: existing CRM / Career Services unchanged, four new portals delegated", () => {
  const presets = reg.portalPresets();
  const by = Object.fromEntries(presets.map((p) => [p.id, p]));
  assert.equal(by.crm.baseUrl, "https://uat-crm.atlasskilltech.app/api/intos/v1");
  assert.equal(by.crm.delegated, false);
  assert.equal(by.career_services.baseUrl, "https://uat-careerconnect.atlasskilltech.app/api/intos/v1");
  assert.equal(by.dashboard.baseUrl, "https://uat-dashboard.atlasskilltech.app/agent-api");
  assert.equal(by.hrms.baseUrl, "https://uat-hr.atlasskilltech.app/agent-api");
  for (const id of ["dashboard", "hrms", "learnx", "admissions"]) {
    assert.equal(by[id].delegated, true, id);
    assert.ok(by[id].baseUrl.endsWith("/agent-api"), id);
    assert.equal(by[id].persona, PERSONAS[id]);
    assert.equal(by[id].name, by[id].label);
    assert.ok(by[id].keyHint);
  }
  // LearnX and Admissions default to their UAT hosts (env overrides).
  if (!process.env.NEXT_PUBLIC_ATLAS_LEARNX_AGENT_URL) assert.equal(by.learnx.baseUrl, "https://uat-learnx.atlasskilltech.app/agent-api");
  if (!process.env.NEXT_PUBLIC_ATLAS_ADMISSIONS_AGENT_URL) assert.equal(by.admissions.baseUrl, "https://uat-admissions.atlasskilltech.app/agent-api");
  assert.equal(by.learnx.hostPlaceholder, false);
  assert.equal(by.admissions.hostPlaceholder, false);
  assert.equal(by.dashboard.hostPlaceholder, false);
  // International (VOYA) defaults to the progression host and acts as the signed-in user.
  if (!process.env.NEXT_PUBLIC_ATLAS_INTERNATIONAL_AGENT_URL) assert.equal(by.international.baseUrl, "https://progression.atlasskilltech.app/api/intos/v1");
  assert.equal(by.international.delegated, true);
  assert.equal(by.international.persona, "VOYA");
});

test("portalAgentFor: actions win over the name, name is the fallback", () => {
  const act = (...ids) => ids.map((id) => ({ id }));
  assert.equal(reg.portalAgentFor({ name: "Something", manifest: { actions: act("list_agents", "nova_brain") } }).persona, "NOVA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS CRM", actions: act("ask_mira") }).persona, "MIRA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS LearnX" }).persona, "SAGE");
  assert.equal(reg.portalAgentFor({ name: "ATLAS Admissions" }).persona, "ARYA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS HRMS" }).persona, "MIRA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS Dashboard" }).persona, "NOVA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS CRM" }).persona, "AILA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS Career Services" }).persona, "KAIRO");
  assert.equal(reg.portalAgentFor({ name: "ATLAS Procurement" }).persona, "ORIN");
  assert.equal(reg.portalAgentFor({ name: "ATLAS Web Insight" }).persona, "IRIS");
  assert.equal(reg.portalAgentFor({ name: "Research Publication" }).persona, "LYRA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS TechTrack" }).persona, "TARA");
  assert.equal(reg.portalAgentFor({ name: "x", baseUrl: "https://techtrack.atlasskilltech.app/agent-api" }).persona, "TARA");
  assert.equal(reg.portalAgentFor({ name: "x", actions: [{ id: "tara_brain" }] }).persona, "TARA");
  assert.equal(reg.portalAgentFor({ name: "Some other project" }), null);
  assert.equal(reg.portalAgentFor(null), null);
});

test("portalAgentFor: explicit portalAgentId wins, even for a renamed plugin or wrong-looking name", () => {
  // The exact failure reported: ARYA/KAIRO plugins renamed away from the keyword,
  // with manifests that do not carry the branded action ids.
  assert.equal(reg.portalAgentFor({ portalAgentId: "career_services", name: "Placements Portal", manifest: { actions: [{ id: "list_drives" }] } }).persona, "KAIRO");
  assert.equal(reg.portalAgentFor({ portalAgentId: "admissions", name: "Admission Enquiry Bot", manifest: { actions: [{ id: "list_applications" }] } }).persona, "ARYA");
  // An explicit id overrides both a conflicting name and conflicting actions.
  assert.equal(reg.portalAgentFor({ portalAgentId: "career_services", name: "ATLAS CRM", actions: [{ id: "ask_aila" }] }).persona, "KAIRO");
  // An unknown/garbage id is ignored and the usual fallbacks still apply.
  assert.equal(reg.portalAgentFor({ portalAgentId: "not_a_real_agent", name: "ATLAS CRM" }).persona, "AILA");
  assert.equal(reg.portalAgentFor({ portalAgentId: "", name: "ATLAS Admissions" }).persona, "ARYA");
});

test("portalAgentFor: a preset host recognises an existing connection with no id and a renamed plugin", () => {
  // Existing ARYA/KAIRO connections (made from the preset, so on the preset host)
  // are recognised without reconnecting, even when renamed and with generic actions.
  assert.equal(reg.portalAgentFor({ name: "Placements Portal", baseUrl: "https://uat-careerconnect.atlasskilltech.app/api/intos/v1", manifest: { actions: [{ id: "list_drives" }] } }).persona, "KAIRO");
  assert.equal(reg.portalAgentFor({ name: "Admission Bot", baseUrl: "https://uat-admissions.atlasskilltech.app/agent-api" }).persona, "ARYA");
  // Host is checked only after branded actions: a real branded action still wins.
  assert.equal(reg.portalAgentFor({ name: "x", baseUrl: "https://uat-careerconnect.atlasskilltech.app/api/intos/v1", actions: [{ id: "nova_brain" }] }).persona, "NOVA");
  // A non-preset host falls through to the name.
  assert.equal(reg.portalAgentFor({ name: "ATLAS CRM", baseUrl: "https://crm.example.edu/agent-api" }).persona, "AILA");
  assert.equal(reg.portalAgentFor({ name: "Totally Custom", baseUrl: "https://unknown.example.com/x" }), null);
});

test("portalAgentFor: AILA and NOVA recognition is unchanged (regression guard)", () => {
  assert.equal(reg.portalAgentFor({ name: "ATLAS CRM" }).persona, "AILA");
  assert.equal(reg.portalAgentFor({ name: "Insight Dashboard" }).persona, "NOVA"); // the real NOVA plugin name
  assert.equal(reg.portalAgentFor({ portalAgentId: "crm", name: "ATLAS CRM" }).persona, "AILA");
  assert.equal(reg.portalAgentFor({ name: "Insight Dashboard", baseUrl: "https://uat-dashboard.atlasskilltech.app/agent-api" }).persona, "NOVA");
});

test("every connectable preset carries a stable portalAgentId equal to its agent id, and isPortalAgentId agrees", () => {
  for (const pr of reg.portalPresets()) {
    assert.equal(pr.portalAgentId, pr.id, pr.id);
    assert.equal(reg.isPortalAgentId(pr.portalAgentId), true, pr.id);
    assert.equal(reg.getPortalAgent(pr.portalAgentId).persona, pr.persona, pr.id);
  }
  assert.equal(reg.isPortalAgentId("career_services"), true);
  assert.equal(reg.isPortalAgentId("admissions"), true);
  assert.equal(reg.isPortalAgentId("nope"), false);
  assert.equal(reg.isPortalAgentId(null), false);
});

test("portalAgentTag names only the actions the project actually exposes", () => {
  assert.equal(reg.portalAgentTag({ name: "ATLAS HRMS", actions: [{ id: "ask_mira" }, { id: "mira_brain" }] }), ' [portal agent MIRA, ask via "ask_mira", brain "mira_brain"]');
  assert.equal(reg.portalAgentTag({ name: "ATLAS HRMS", actions: [] }), " [portal agent MIRA]");
  assert.equal(reg.portalAgentTag({ name: "Other", actions: [] }), "");
});

test("planner prompt lists every portal agent with its ask and brain action", () => {
  const prompt = plannerSystemPrompt({ projects: "" });
  for (const p of reg.PORTAL_AGENTS) {
    assert.ok(prompt.includes(p.persona), p.persona);
    assert.ok(prompt.includes(p.askAction), p.askAction);
    assert.ok(prompt.includes(p.brainAction), p.brainAction);
  }
});

test("suggestions: chips for every new portal agent, unique labels", () => {
  const labels = PROMPT_SUGGESTIONS.map((s) => s.label);
  assert.equal(new Set(labels).size, labels.length);
  const text = PROMPT_SUGGESTIONS.map((s) => s.prompt).join("\n");
  for (const name of ["NOVA", "MIRA", "SAGE", "ARYA"]) assert.ok(text.includes(name), name);
  for (const l of ["Pending approvals nudge", "Weekly attendance irregularities", "Grading queue", "At-risk students", "Daily admissions brief", "Document backlog watch", "Bot leads not pushed"]) {
    assert.ok(labels.includes(l), l);
  }
});

test("every agent records what its name stands for, plus the NEXUS super agent", async () => {
  const reg = await import("../src/lib/portals/portalAgents.js");
  for (const p of reg.PORTAL_AGENTS) assert.ok(typeof p.meaning === "string" && p.meaning.length > 5, p.persona);
  assert.equal(reg.SUPER_AGENT.name, "NEXUS");
  assert.equal(reg.SUPER_AGENT.meaning, "Networked Executive for Unified Systems");
});

test("Procurement / Web Insight / Research: presets, existing connections recognised by host", () => {
  const by = Object.fromEntries(reg.portalPresets().map((p) => [p.id, p]));
  if (!process.env.NEXT_PUBLIC_ATLAS_PROCUREMENT_AGENT_URL) assert.equal(by.procurement.baseUrl, "https://procurement.atlasskilltech.app/agent-api");
  if (!process.env.NEXT_PUBLIC_ATLAS_WEB_INSIGHT_AGENT_URL) assert.equal(by.web_insight.baseUrl, "https://webinsight.atlasskilltech.app/api/agent-api");
  if (!process.env.NEXT_PUBLIC_ATLAS_RESEARCH_AGENT_URL) assert.equal(by.research.baseUrl, "https://research.atlasskilltech.app/agent-api");
  for (const id of ["procurement", "web_insight", "research"]) {
    assert.equal(by[id].delegated, true, id);
    assert.equal(by[id].persona, PERSONAS[id]);
  }
  // Plugins connected before the personas existed (any name) are matched by their host.
  assert.equal(reg.portalAgentFor({ name: "Purchasing", baseUrl: "https://procurement.atlasskilltech.app/agent-api" }).persona, "ORIN");
  assert.equal(reg.portalAgentFor({ name: "Website", baseUrl: "https://webinsight.atlasskilltech.app/api/agent-api" }).persona, "IRIS");
  assert.equal(reg.portalAgentFor({ name: "Papers", baseUrl: "https://research.atlasskilltech.app/agent-api" }).persona, "LYRA");
  // …and by their branded actions once the portal publishes them.
  assert.equal(reg.portalAgentFor({ name: "x", actions: [{ id: "orin_brain" }] }).persona, "ORIN");
  assert.equal(reg.portalAgentFor({ name: "x", actions: [{ id: "ask_iris" }] }).persona, "IRIS");
  assert.equal(reg.portalAgentFor({ name: "x", actions: [{ id: "lyra_memory" }] }).persona, "LYRA");
});

test("portalAgentFor: brand names and production hosts (Corporate Hustle, International)", () => {
  assert.equal(reg.portalAgentFor({ name: "Corporate Hustle" }).persona, "KAIRO");
  assert.equal(reg.portalAgentFor({ name: "Jobs", baseUrl: "https://careerconnect.atlasskilltech.app/api/intos/v1" }).persona, "KAIRO");
  assert.equal(reg.portalAgentFor({ name: "Global office", baseUrl: "https://progression.atlasskilltech.app/api/intos/v1" }).persona, "VOYA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS Progression" }).persona, "VOYA");
  assert.equal(reg.portalAgentFor({ name: "ATLAS International" }).persona, "VOYA");
});

test("TARA (TechTrack): preset, avatar, and a name that is also an ordinary word", async () => {
  const by = Object.fromEntries(reg.portalPresets().map((p) => [p.id, p]));
  if (!process.env.NEXT_PUBLIC_ATLAS_TECHTRACK_AGENT_URL) assert.equal(by.techtrack.baseUrl, "https://techtrack.atlasskilltech.app/agent-api");
  assert.equal(by.techtrack.delegated, true);
  assert.equal(by.techtrack.persona, "TARA");
  const { existsSync } = await import("node:fs");
  assert.ok(existsSync(new URL("../public/agents/tara.svg", import.meta.url)));
  const names = (t) => reg.mentionedPortalAgents(t).map((a) => a.persona);
  assert.deepEqual(names("ask TARA for the open tickets"), ["TARA"]);
  assert.deepEqual(names("Tara, raise a ticket"), ["TARA"]);
  assert.deepEqual(names("my sister tara is visiting"), []);
  assert.deepEqual(names("what is pending in TechTrack?"), ["TARA"]);
});
