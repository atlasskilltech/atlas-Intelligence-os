#!/usr/bin/env node
// Checks every portal agent on the NEXUS Agent Network, end to end, from the
// IntelligenceOS server (the only place the portal keys are decrypted).
//
//   cd /path/to/atlas-Intelligence-os
//   node --conditions=react-server scripts/check-agent-network.mjs [--agent SAGE]... [--json]
//   (or: npm run network:check)
//
// For each of the ten portal agents it:
//   1. finds the connected project (Connectors) that belongs to the agent,
//   2. fetches GET <url>/manifest with the project key (live),
//   3. checks ask_<agent>, <agent>_brain, <agent>_activity (and <agent>_memory) are listed,
//   4. reports the two-way sync (events) state,
//   5. pulls <agent>_activity exactly as the Agent Network does — the call whose failure
//      shows the agent as UNREACHABLE — and prints a plain-language fix.
// Read-only: nothing is written to the projects or the portals.
//
// Reads .env.local / .env from the current directory (DATA_DIR, CONNECTOR_ENCRYPTION_KEY …),
// so run it from the app folder with the SAME environment as the server.
// Exit code: 0 = every connected agent healthy, 1 = at least one failed, 2 = some not connected.
import { existsSync } from "node:fs";

for (const f of [".env.local", ".env"]) if (existsSync(f)) process.loadEnvFile(f);

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const only = args.flatMap((a, i) => (a === "--agent" && args[i + 1] ? [args[i + 1].toUpperCase()] : []));

const { listProjects, fetchManifest, projectKey } = await import("../src/lib/connectors/projects/projectRepo.js");
const { PORTAL_AGENTS, portalAgentFor } = await import("../src/lib/portals/portalAgents.js");
const { fetchActivity, pickScore } = await import("../src/lib/activity/agentNetwork.js");
const { diagnoseAgent, exitCode } = await import("../src/lib/activity/networkDiagnose.js");

const projects = await listProjects();
const usable = (p) => p && p.enabled && p.status === "connected";
const byAgent = new Map();
for (const p of projects) {
  const a = portalAgentFor(p);
  if (!a) continue;
  const cur = byAgent.get(a.id);
  if (!cur || pickScore(p, a) > pickScore(cur, a)) byAgent.set(a.id, p);
}

const agents = PORTAL_AGENTS.filter((a) => !only.length || only.includes(a.persona));
const results = await Promise.all(
  agents.map(async (agent) => {
    const project = byAgent.get(agent.id) || null;
    if (!project) return diagnoseAgent(agent, { project: null });
    let manifest;
    try {
      const doc = await fetchManifest(project.baseUrl, projectKey(project), project.delegated && project.superMemoryRunAs ? { userEmail: project.superMemoryRunAs } : {});
      manifest = { ok: true, actionIds: (doc.actions || []).map((x) => x.id), actions: doc.actions || [] };
    } catch (err) {
      manifest = { ok: false, error: err.message };
    }
    let activity = null;
    const action = manifest.ok && manifest.actions.find((x) => x.id === agent.activityAction && x.method === "GET");
    if (action) {
      const r = await fetchActivity(project, action, { now: Date.now() });
      activity = r.error ? { ok: false, error: r.error } : { ok: true, state: r.status?.state || null };
    }
    return diagnoseAgent(agent, { project, manifest, activity });
  }),
);

if (asJson) {
  console.log(JSON.stringify(results, null, 2));
} else {
  const ICON = { ok: "OK  ", warn: "WARN", fail: "FAIL", offline: "----" };
  console.log(`NEXUS Agent Network check — ${new Date().toISOString()}\n`);
  for (const r of results) {
    console.log(`[${ICON[r.verdict]}] ${r.persona.padEnd(6)} ${r.portal}`);
    for (const c of r.checks) console.log(`         ${c.ok ? "✓" : "✗"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
    for (const f of r.fixes) console.log(`         → ${f}`);
  }
  const n = (v) => results.filter((r) => r.verdict === v).length;
  console.log(`\n${n("ok")} healthy, ${n("warn")} with warnings, ${n("fail")} failing, ${n("offline")} not connected.`);
}
process.exit(exitCode(results));
