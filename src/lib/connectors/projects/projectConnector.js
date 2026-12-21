import "server-only";
import { getSecretValues } from "../../config/env.js";
import { redact } from "../../security/redact.js";
import { defineConnector } from "../defineConnector.js";
import { parseBody } from "../http/parseBody.js";
import { safeFetch } from "../http/safeFetch.js";
import { portalAgentByAction, portalAgentFor, portalAgentTag } from "../../portals/portalAgents.js";
import { resolveTimeZone } from "../../assistant/greeting.js";
import { checkParams } from "./manifest.js";
import { USER_AGENT, USER_HEADER, fetchManifest, getProject, listProjects, markProjectError, projectKey } from "./projectRepo.js";

/**
 * ATLAS projects connector (catalog id `atlas_project`).
 *   atlas_project.read  → actions the project marks "read"  (runs automatically)
 *   atlas_project.write → actions that change data          (approval; simulated in test runs)
 * The agent names a project + action from the manifest; everything else
 * (URL, method, key) comes from the stored connection.
 *
 * Every project acts as a NAMED PERSON (owner rule, Dec 2026 — the old
 * per-project `delegated` switch is gone): every call carries
 * X-IntelligenceOS-User: <signed-in user / agent owner email>, the portal
 * applies that person's own permissions, and the actions an agent may see and
 * use come from the manifest fetched for that user. A call with no person is
 * never sent — the portals refuse it (403 USER_REQUIRED).
 */

export const TZ_HEADER = "X-IntelligenceOS-Timezone";

const clean = (s) => redact(String(s ?? ""), getSecretValues());
const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}… [truncated]` : s);
const headerSafe = (s) => String(s || "").replace(/[^\x20-\x7e]/g, "").slice(0, 120);
const ofKind = (kind) => (a) => (kind === "read" ? a.risk === "read" : a.risk !== "read");

const usable = (p) => p.enabled && p.status === "connected";
const PROJECT_MAX_BYTES = 8_000_000;

// ---------------------------------------------------------------------------
// Per-user manifests (delegated projects), cached for 10 minutes
// ---------------------------------------------------------------------------

/**
 * Actions only a PERSON may use, from the Approvals inbox (docs/AGENT_API_SPEC.md §2d):
 * deciding a portal agent's proposal. They are never shown to the planner, NEXUS
 * chat or any agent run, and callAction refuses them unless the caller is the
 * Approvals module acting for a named person ({ human: true }) — so an agent can
 * never approve its own proposal, even if a prompt asks it to.
 */
export const HUMAN_ONLY_ACTIONS = new Set(["list_pending_actions", "approve_action", "reject_action"]);
const agentSafe = (list) => list.filter((a) => !HUMAN_ONLY_ACTIONS.has(a.id));

const USER_MANIFEST_TTL_MS = 10 * 60_000;
const userManifests = new Map(); // `${projectId}|${keyLast4}|${email}` → { at, actions, refused }

/**
 * Actions this user may use in this project.
 * Returns { actions, refused?: message, source: "user" | "project" }.
 * Falls back to the project-wide list when there is no email or the project
 * can't be reached (the project still checks every call itself).
 */
export async function actionsFor(p, userEmail, { now = Date.now(), human = false } = {}) {
  const r = await actionsForAny(p, userEmail, { now });
  return human ? r : { ...r, actions: agentSafe(r.actions) };
}

async function actionsForAny(p, userEmail, { now }) {
  if (!userEmail) return { actions: p.manifest.actions, source: "project" };
  const key = `${p.id}|${p.keyLast4}|${userEmail.toLowerCase()}`;
  const hit = userManifests.get(key);
  if (hit && now - hit.at < USER_MANIFEST_TTL_MS) return hit.value;
  let value;
  try {
    const m = await fetchManifest(p.baseUrl, projectKey(p), { userEmail });
    value = { actions: m.actions, source: "user" };
  } catch (err) {
    if (err?.userRefused) value = { actions: [], refused: err.publicMessage, source: "user" };
    else return { actions: p.manifest.actions, source: "project" }; // not cached: try again next time
  }
  userManifests.set(key, { at: now, value });
  return value;
}

/** Tests / after a key change. */
export function clearUserManifestCache() {
  userManifests.clear();
}

// ---------------------------------------------------------------------------
// Links returned by a project (draft_url / confirm_url) → buttons on the run page
// ---------------------------------------------------------------------------

const LINK_KEYS = { draft_url: "draft", confirm_url: "confirm" };

/**
 * Finds draft_url / confirm_url values in a response (up to 3 levels deep, max 10).
 * Only https links on the project's own site are kept, so text from the
 * project (or injected into it) can't turn into a button to another website.
 */
export function extractLinks(data, project) {
  const origin = new URL(project.baseUrl).origin;
  const out = [];
  const walk = (v, depth) => {
    if (out.length >= 10 || depth > 3 || v == null || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    for (const [k, val] of Object.entries(v)) {
      if (LINK_KEYS[k] && typeof val === "string") {
        try {
          const u = new URL(val, origin);
          if (u.origin === origin && (u.protocol === "https:" || u.hostname === "127.0.0.1")) {
            out.push({ kind: LINK_KEYS[k], url: u.toString(), projectId: project.id, projectName: project.name });
          }
        } catch {
          /* not a URL */
        }
      } else walk(val, depth + 1);
    }
  };
  walk(data, 0);
  return out.filter((l, i) => out.findIndex((x) => x.url === l.url) === i);
}

// ---------------------------------------------------------------------------
// Calling an action
// ---------------------------------------------------------------------------

/**
 * Runs one action. `tool` is "read" / "write" from the agent, or null for the admin test.
 * `userEmail` is the agent owner's (or, for the admin test, the admin's) email;
 * delegated projects require it.
 * `timeZone` is the acting person's IANA zone (sent as X-IntelligenceOS-Timezone; IST when unknown).
 * Returns { status, data, truncated, durationMs, links, project }; throws Error with a plain message.
 */
/**
 * " nova_brain is NOVA's (ATLAS Dashboard); ATLAS Web Insight's agent is IRIS:
 * use iris_brain." when the model used another portal agent's branded action
 * on this project, else "". Pure.
 */
export function wrongAgentHint(actionId, project, allowedActions = []) {
  const other = portalAgentByAction(actionId);
  const mine = portalAgentFor(project);
  if (!other || !mine || other.id === mine.id) return "";
  const kind = ["ask", "brain", "memory", "activity"].find((k) => other[`${k}Action`] === actionId);
  const want = kind && mine[`${kind}Action`];
  const ok = want && allowedActions.some((a) => a.id === want);
  return ` ${actionId} is ${other.persona}'s (${other.portal}); ${project.name}'s agent is ${mine.persona}${ok ? `: use ${want}` : ""}.`;
}

/**
 * " There is no such action: never guess action ids. For a figure or answer no
 * action returns, ask ORIN: ask_orin {"question": "…"} (orin_brain is the
 * snapshot)." for an invented id on a project whose portal agent can be asked,
 * else "". Pure.
 */
export function unknownActionHint(actionId, project, allowedActions = []) {
  if (portalAgentByAction(actionId)) return ""; // another agent's id: wrongAgentHint explains it
  const mine = portalAgentFor(project);
  const ids = allowedActions.map((a) => a.id);
  if (!mine || !mine.askAction || !ids.includes(mine.askAction)) return "";
  const brain = mine.brainAction && ids.includes(mine.brainAction) ? ` (${mine.brainAction} is the snapshot)` : "";
  return ` There is no such action: never guess action ids. For a figure or answer no action returns, ask ${mine.persona}: ${mine.askAction} {"question": "…"}${brain}.`;
}

/**
 * The allowed action a near-miss id stands for, or null: a case / dash variant of
 * an allowed id, or a generic portal-agent action ("brain", "ask",
 * "procurement_brain") → this project's branded one ("orin_brain"). Another
 * portal agent's branded id is not remapped (wrongAgentHint explains it). Pure.
 */
export function resolveActionAlias(actionId, project, allowedActions = []) {
  const ids = allowedActions.map((a) => a.id);
  const key = String(actionId || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (ids.includes(key)) return key;
  if (portalAgentByAction(key)) return null;
  const mine = portalAgentFor(project);
  if (mine) {
    const kinds = { ask: "ask", brain: "brain", memory: "memory", activity: "activity", snapshot: "brain" };
    const prefixes = ["", `${mine.id}_`, `${mine.persona.toLowerCase()}_`, "portal_", "agent_", "project_"];
    for (const [word, kind] of Object.entries(kinds)) {
      if (!prefixes.some((pre) => key === `${pre}${word}`) && key !== `${word}_${mine.persona.toLowerCase()}`) continue;
      const want = mine[`${kind}Action`];
      return want && ids.includes(want) ? want : null;
    }
  }
  return listActionFor(key, allowedActions);
}

// First words that mean "change something": such a guess is never mapped to a read action.
const WRITE_VERBS = new Set(["create", "add", "new", "approve", "reject", "delete", "remove", "update", "edit", "cancel", "submit", "send", "raise", "draft", "set", "close", "assign", "post", "make"]);

/**
 * A data name used as an action ("purchase_requests", "list_requests",
 * "all_requests") → the one read action that searches / lists that noun
 * ("search_requests"), or null when none or several fit. Pure.
 */
export function listActionFor(key, allowedActions = []) {
  const words = String(key || "").split("_").filter(Boolean);
  if (!words.length || WRITE_VERBS.has(words[0])) return null;
  const noun = words[words.length - 1];
  if (noun.length < 4) return null;
  const nouns = noun.endsWith("s") ? [noun, noun.slice(0, -1)] : [noun, `${noun}s`];
  const want = new Set(["search", "list", "find"].flatMap((v) => nouns.map((n) => `${v}_${n}`)));
  const hits = allowedActions.filter((a) => want.has(a.id) && (a.risk || "read") === "read");
  return hits.length === 1 ? hits[0].id : null;
}

// Words models put in "action" when they mean the tool itself (atlas_project.read) rather than one of the project's actions.
const GENERIC_ACTION_WORDS = new Set(["read", "write", "call", "run", "execute", "invoke", "get", "fetch", "query", "action", "tool", "read_from_project", "write_to_project", "atlas_project", "atlas_project_read", "atlas_project_write"]);

/**
 * A tool word sent as the action ("read", "run") with the real action nested in
 * params ({ action: "orin_brain", params: {...} }) → { actionId, params } for it.
 * Returns null when actionId is not such a word; throws a plain Error when it
 * is, but no allowed action is named inside. Pure.
 */
export function unwrapGenericAction(actionId, params, allowedActions = []) {
  const key = String(actionId || "").trim().toLowerCase().replace(/[\s.-]+/g, "_");
  if (!GENERIC_ACTION_WORDS.has(key)) return null;
  const ids = allowedActions.map((a) => a.id);
  const p = params && typeof params === "object" && !Array.isArray(params) ? params : {};
  for (const field of ["action", "action_id", "actionId", "id", "name", "tool"]) {
    const v = typeof p[field] === "string" ? p[field].trim() : "";
    if (!v || !ids.includes(v)) continue;
    const { [field]: _drop, params: inner, ...rest } = p;
    const next = inner && typeof inner === "object" && !Array.isArray(inner) ? { ...rest, ...inner } : rest;
    return { actionId: v, params: next };
  }
  throw new Error(`"${actionId}" is the tool, not an action. Set "action" to one of the project's action ids (e.g. ${ids.slice(0, 3).join(", ") || "none"}) and put only that action's parameters in "params". Allowed: ${ids.join(", ") || "none"}.`);
}

export async function callAction({ projectId, actionId, tool = null, params = {}, run = null, userEmail = null, timeZone = null, allowDisabled = false, human = false }) {
  if (HUMAN_ONLY_ACTIONS.has(actionId) && (!human || run || tool)) {
    throw new Error(`"${actionId}" decides a portal agent's proposal, and only a person may do that, from IntelligenceOS → Approvals.`);
  }
  let p;
  try {
    p = await getProject(projectId);
  } catch {
    throw new Error(`Unknown project "${projectId}". Use one of the projects listed in the tool description.`);
  }
  if (!p.enabled && !allowDisabled) throw new Error(`The project "${p.name}" is disabled by an administrator.`);
  if (p.status !== "connected" && !allowDisabled) throw new Error(`The project "${p.name}" is not connected right now: ${p.lastError || "re-sync it"}.`);
  const email = userEmail || run?.ownerEmail || null;
  if (!email) {
    throw new Error(`${p.name} only works for a named person, but no signed-in user is known for this call (the agent's owner has no email). Ask an administrator.`);
  }

  const allowed = await actionsFor(p, email, { human });
  if (allowed.refused) throw new Error(`${allowed.refused} Ask the ${p.name} administrator for access.`);
  if (!allowed.actions.some((a) => a.id === actionId)) {
    const unwrapped = unwrapGenericAction(actionId, params, allowed.actions);
    if (unwrapped) ({ actionId, params } = unwrapped);
  }
  const action = allowed.actions.find((a) => a.id === actionId) || allowed.actions.find((a) => a.id === resolveActionAlias(actionId, p, allowed.actions));
  if (!action) {
    const who = allowed.source === "user" ? ` for ${email}` : "";
    throw new Error(`"${actionId}" is not allowed in ${p.name}${who}.${wrongAgentHint(actionId, p, allowed.actions) || unknownActionHint(actionId, p, allowed.actions)} Allowed: ${allowed.actions.map((a) => a.id).join(", ") || "none"}.`);
  }
  actionId = action.id;
  if (tool === "read" && action.risk !== "read") throw new Error(`"${actionId}" changes data. Use atlas_project.write for it.`);
  if (tool === "write" && action.risk === "read") throw new Error(`"${actionId}" only reads data. Use atlas_project.read for it.`);

  const values = checkParams(action, params, { timeZone: resolveTimeZone(timeZone || run?.timeZone) });
  const path = action.path.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, n) => encodeURIComponent(String(values.path[n])));
  const url = new URL(p.baseUrl + path);
  for (const [k, v] of Object.entries(values.query)) url.searchParams.set(k, String(v));

  const headers = {
    Authorization: `Bearer ${projectKey(p)}`,
    Accept: "application/json",
    "User-Agent": USER_AGENT,
    ...(run ? { "X-IntelligenceOS-Agent": headerSafe(run.agentName), "X-IntelligenceOS-Run": headerSafe(run.id) } : {}),
    [USER_HEADER]: headerSafe(email),
    // Acting as a person: their clock, so the portal agent greets and says "today" correctly (etiquette A1).
    ...(email ? { [TZ_HEADER]: resolveTimeZone(timeZone || run?.timeZone) } : {}),
  };
  let body;
  if (action.method === "POST") {
    body = JSON.stringify(values.body);
    headers["Content-Type"] = "application/json";
  }

  // Project APIs can return whole timetables / registers: allow up to 8 MB. The
  // engine turns big lists into datasets the agent can query (engine/dataTool.js).
  const res = await safeFetch(url, { method: action.method, headers, body, maxBytes: PROJECT_MAX_BYTES });
  const data = parseBody(res);
  if (res.status === 401) {
    const msg = "The project rejected the key (revoked or expired). An administrator must replace it.";
    await markProjectError(p.id, msg);
    throw new Error(`${p.name}: ${msg}`);
  }
  if (res.status === 403) {
    const why = clean(typeof data?.error === "string" ? data.error : typeof data === "string" ? data : "").slice(0, 300);
    // A per-user refusal: tell this user why; the project itself is fine.
    throw Object.assign(
      new Error(`${p.name} refused "${actionId}" for ${email}${why ? `: ${why}` : "."} Ask the ${p.name} administrator if you need this.`),
      { portalRefused: true, portal: p.name, why, requiredRole: requiredRoleFrom(data, why) },
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const detail = typeof data === "string" ? data : JSON.stringify(data ?? "");
    throw new Error(clean(`${p.name} returned HTTP ${res.status}.${detail ? ` Response: ${clip(detail, 500)}` : ""}`));
  }
  const safeData = JSON.parse(clean(JSON.stringify(data)));
  return { status: res.status, data: safeData, truncated: res.truncated, durationMs: res.durationMs, links: extractLinks(safeData, p), project: p };
}

/**
 * The role a portal says is needed, when its refusal names one: a
 * `requiredRole` / `role` field, else "the <X> role" / "<X> access" in its
 * message. Null when the refusal does not say. Pure.
 */
export function requiredRoleFrom(data, why = "") {
  const field = data && typeof data === "object" ? data.requiredRole || data.required_role || data.error?.requiredRole : null;
  if (typeof field === "string" && field.trim()) return field.trim().slice(0, 60);
  const m = /\b([A-Z][A-Za-z]*(?:\s[A-Z][A-Za-z]*){0,3})\s+(?:role|access)\b/.exec(String(why || ""));
  return m && !/^(The|Your|This|No|Own|Read|Write)$/i.test(m[1].trim()) ? m[1].trim() : null;
}

// ---------------------------------------------------------------------------
// Tool descriptions and readiness (per agent owner)
// ---------------------------------------------------------------------------

const paramText = (a) =>
  a.params.length
    ? ` [params: ${a.params
        .map((p) => `${p.name}${p.required ? "*" : ""} (${p.type}${p.enum ? `: ${p.enum.join("|")}` : ""})${p.description ? ` ${p.description}` : ""}`)
        .join("; ")}]`
    : "";

/** How much project text one agent-run tool description may carry (the run's tool list). */
export const RUN_DESCRIBE_BUDGET = 16_000;

/** True when the plan text names this project (its id, or one of its action ids) — pure. */
export function planMentions(planText, p, actions = []) {
  const t = String(planText || "");
  if (!t) return false;
  if (t.includes(p.id)) return true;
  return actions.some((a) => a?.id && a.id.length >= 6 && t.includes(a.id));
}

/**
 * Connected projects and their actions of one kind ("read" or "write"), for tool
 * descriptions and the planner. With `userEmail`, delegated projects list only
 * what that user may do.
 *
 * `budget` (characters; default: no limit) keeps the text within a tool
 * description without silently dropping projects: projects the agent's plan
 * names (`planText`) come first and in full, the others follow in full while
 * they fit, then as action ids only, and any that still do not fit are named
 * at the end. (Cutting the text at a fixed length used to hide every project
 * after the first big one — e.g. Web Insight behind Admissions + HRMS.)
 */
export async function describeProjects(kind, { userEmail = null, onlyIds = null, planText = "", budget = Infinity } = {}) {
  const only = Array.isArray(onlyIds) && onlyIds.length ? new Set(onlyIds) : null;
  const blocks = [];
  for (const p of await listProjects()) {
    if (!usable(p)) continue;
    if (only && !only.has(p.id)) continue;
    const { actions } = await actionsFor(p, userEmail);
    const acts = actions.filter(ofKind(kind));
    if (!acts.length) continue;
    const head = `Project "${p.id}" — ${p.name}${portalAgentTag({ name: p.name, baseUrl: p.baseUrl, portalAgentId: p.portalAgentId, actions })}`;
    blocks.push({
      id: p.id,
      named: planMentions(planText, p, acts),
      full: [head, ...acts.map((a) => `  - action "${a.id}": ${a.name}${a.description ? ` — ${a.description}` : ""}${paramText(a)}`)].join("\n"),
      short: `${head}\n  - actions (details omitted to fit): ${acts.map((a) => `"${a.id}" (${a.name})`).join(", ")}`,
    });
  }
  if (!blocks.length) return "";
  const title = "Connected projects (* = required):";
  const ordered = [...blocks.filter((b) => b.named), ...blocks.filter((b) => !b.named)];
  const out = [];
  const left = [];
  let used = title.length + 200; // room for the closing note
  for (const b of ordered) {
    const text = used + b.full.length + 1 <= budget ? b.full : used + b.short.length + 1 <= budget ? b.short : null;
    if (text == null) {
      left.push(b.id);
      continue;
    }
    out.push(text);
    used += text.length + 1;
  }
  if (left.length) out.push(`Also connected (no room to list their actions here): ${left.map((id) => `"${id}"`).join(", ")}.`);
  return `${title}\n${out.join("\n")}`;
}

async function hasActions(kind, userEmail, onlyIds = null) {
  const only = Array.isArray(onlyIds) && onlyIds.length ? new Set(onlyIds) : null;
  for (const p of await listProjects()) {
    if (!usable(p)) continue;
    if (only && !only.has(p.id)) continue;
    if ((await actionsFor(p, userEmail)).actions.some(ofKind(kind))) return true;
  }
  return false;
}

const tool = (kind) => ({
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["project", "action"],
    properties: {
      project: { type: "string", maxLength: 40, description: "Project id, from the list of connected projects." },
      action: {
        type: "string",
        maxLength: 60,
        description: `One action id from that project's list in this tool's description (e.g. "search_requests") — not "${kind}" or another tool name.`,
      },
      params: { type: "object", description: "The action's parameters, e.g. {\"status\": \"new\", \"limit\": 20}." },
    },
  },
  isReady: (ctx) => hasActions(kind, ctx?.ownerEmail || null, ctx?.projectIds),
  describe: (ctx) =>
    describeProjects(kind, { userEmail: ctx?.ownerEmail || null, onlyIds: ctx?.projectIds, planText: ctx?.planText || "", budget: RUN_DESCRIBE_BUDGET }),
  describeMax: RUN_DESCRIBE_BUDGET,
  async execute(args, ctx) {
    // An agent locked to chosen connectors may only call those projects.
    const locked = ctx?.run?.projectIds;
    if (Array.isArray(locked) && locked.length && !locked.includes(args.project)) {
      throw new Error(`Project "${args.project}" is not one of this agent's connectors (${locked.join(", ")}). Use only those.`);
    }
    const r = await callAction({ projectId: args.project, actionId: args.action, tool: kind, params: args.params || {}, run: ctx?.run });
    for (const link of r.links) await ctx?.addLink?.(link);
    const note = r.links.length
      ? `Nothing is final yet: the owner must open ${r.links.length === 1 ? "the link" : "the links"} in ${r.project.name} to ${r.links.some((l) => l.kind === "confirm") ? "confirm" : "review and submit"}. Say so in your summary.`
      : null;
    return {
      status: r.status,
      data: r.data,
      ...(r.truncated
        ? { note: `The response was larger than ${PROJECT_MAX_BYTES / 1_000_000} MB and was cut off. Call the action again with filters (e.g. a date, school or limit parameter) to get a smaller result.` }
        : {}),
      ...(note ? { nextStep: note } : {}),
    };
  },
});

export const projectConnector = defineConnector({
  id: "atlas_project",
  actions: { read: tool("read"), write: tool("write") },
  async status() {
    const list = await listProjects();
    const ok = list.filter(usable);
    if (ok.length) return { ready: true, message: `${ok.length} project${ok.length === 1 ? "" : "s"} connected` };
    return { ready: false, message: list.length ? "No project is usable — check its key" : "No projects connected yet" };
  },
});
