/**
 * Agent Network health check (pure): turns what we know about one portal
 * agent's connection into a verdict and a plain-language fix. Used by
 * scripts/check-agent-network.mjs, which gathers the facts on the server.
 *
 * facts = {
 *   project:   the stored project record or null,
 *   manifest:  { ok, error, actionIds[] } from a fresh GET <url>/manifest,
 *   activity:  { ok, error } from a fresh `<agent>_activity` pull, or null when not tried,
 * }
 */

export const VERDICT = Object.freeze({ OK: "ok", WARN: "warn", FAIL: "fail", OFFLINE: "offline" });

/** Plain-language fix for an activity-pull error (the reason the Network shows "unreachable"). */
export function activityHint(error, { persona = "the agent", runAs = null } = {}) {
  const e = String(error || "");
  if (/HTTP 401/.test(e)) return "The portal rejected the project key (revoked or expired). Generate a new key on the portal and paste it under Connectors → the project → Update key.";
  if (/HTTP 403/.test(e)) {
    return runAs
      ? `The portal refused the "super memory runs as" user (${runAs}) for ${persona}'s activity. Pick a portal admin (staff) account there, or tick the agent / activity scope on the key.`
      : `The key is missing the scope for ${persona}'s activity (usually the agent "ask" scope). Edit the key on the portal and tick it.`;
  }
  if (/HTTP 404/.test(e)) return `The portal has not deployed ${persona}'s activity endpoint yet. Deploy the portal's latest build, then Re-check access.`;
  if (/HTTP 5\d\d/.test(e)) return "The portal answered with a server error. Check the portal's logs (pm2 logs) for the activity route.";
  if (/abort|timeout|timed out/i.test(e)) return "The portal took longer than 8 s to answer. Check it is up and not overloaded.";
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(e)) return "The portal host name does not resolve from the IntelligenceOS server. Check the project URL / DNS.";
  if (/ECONNREFUSED|ECONNRESET|socket|certificate|SSL|TLS/i.test(e)) return "IntelligenceOS cannot open a connection to the portal (down, firewall, or certificate). Check the portal is running and its HTTPS certificate is valid.";
  if (/private|blocked|not allowed/i.test(e)) return "The URL points at a private / blocked address. Use the portal's public https URL.";
  return e ? `Activity pull failed: ${e}` : "Activity pull failed.";
}

/** Verdict for one portal agent (pure). */
export function diagnoseAgent(agent, facts = {}) {
  const { project, manifest, activity } = facts;
  const out = { persona: agent.persona, portal: agent.portal, verdict: VERDICT.OK, checks: [], fixes: [] };
  const check = (name, ok, detail = "") => out.checks.push({ name, ok, detail });
  const fail = (fix) => {
    out.verdict = VERDICT.FAIL;
    if (fix) out.fixes.push(fix);
  };
  const warn = (fix) => {
    if (out.verdict === VERDICT.OK) out.verdict = VERDICT.WARN;
    if (fix) out.fixes.push(fix);
  };

  if (!project) {
    out.verdict = VERDICT.OFFLINE;
    check("connected", false, "no project");
    out.fixes.push(`Connect it: IntelligenceOS → Connectors → Connect project → chip "${agent.portal} · ${agent.persona}", paste the portal's key, Connect.`);
    return out;
  }
  check("connected", true, project.baseUrl);

  const usable = project.enabled && project.status === "connected";
  check("enabled", usable, usable ? "" : `status ${project.status || "?"}${project.enabled ? "" : ", disabled"}`);
  if (!usable) fail(project.enabled ? `The project is in "${project.status}" state${project.lastError ? ` (${project.lastError})` : ""}. Open it and click Re-check access.` : "The project is switched off. Turn it on in Connectors.");

  if (!manifest?.ok) {
    check("manifest", false, manifest?.error || "not fetched");
    fail(manifest?.error ? `Manifest: ${manifest.error}` : null);
    return out;
  }
  check("manifest", true, `${manifest.actionIds.length} actions`);

  const ids = new Set(manifest.actionIds);
  for (const [label, id, required] of [
    ["ask", agent.askAction, true],
    ["brain", agent.brainAction, true],
    ["activity", agent.activityAction, true],
    ["memory", agent.memoryAction, false],
  ]) {
    if (!id) continue;
    const has = ids.has(id) || (label === "ask" && (ids.has("ask") || ids.has("agent_ask")));
    check(label, has, id);
    if (!has) {
      const msg = `"${id}" is not in the manifest — tick its scope on the portal key (or deploy the portal's agent), then Re-check access.`;
      if (required) warn(msg);
    }
  }

  const ev = project.events || {};
  if (project.manifest?.events?.register) {
    check("two-way sync", !!ev.registered, ev.registered ? (ev.lastEventAt ? `last event ${ev.lastEventAt}` : "registered, no event yet") : ev.error || "not registered");
    if (!ev.registered) warn(ev.error ? `Two-way sync: ${ev.error}` : "Two-way sync not registered — open the project and click Re-check access (APP_URL must be set on IntelligenceOS).");
  }

  if (activity) {
    check("activity pull", !!activity.ok, activity.ok ? "" : activity.error);
    if (!activity.ok) fail(activityHint(activity.error, { persona: agent.persona, runAs: project.superMemoryRunAs || null }));
  }
  return out;
}

/** Overall exit code: 0 all ok/warn, 1 any fail, 2 any not connected (and nothing failed). */
export function exitCode(results) {
  if (results.some((r) => r.verdict === VERDICT.FAIL)) return 1;
  if (results.some((r) => r.verdict === VERDICT.OFFLINE)) return 2;
  return 0;
}
