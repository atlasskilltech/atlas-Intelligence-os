import "server-only";
import { getSecretValues } from "../config/env.js";
import { parseBody } from "../connectors/http/parseBody.js";
import { safeFetch } from "../connectors/http/safeFetch.js";
import { readMirrors, storePull } from "../connectors/projects/projectEvents.js";
import { USER_AGENT, USER_HEADER, listProjects, projectKey, refreshManifest } from "../connectors/projects/projectRepo.js";
import { readSuperMemory } from "../memory/superMemory.js";
import { PORTAL_AGENTS, SUPER_AGENT, portalAgentFor } from "../portals/portalAgents.js";
import { ACTIVE_STATUSES, listRuns } from "../runs/runRepo.js";
import { redact } from "../security/redact.js";
import { ACTIVE_MAX_MS, effectiveState, isPlainRead, scrubText, slimActivity, slimStatus, slimToday, todayCounts, workingNow } from "./activityCore.js";

/**
 * Agent Network (docs/AGENT_ACTIVITY.md C5): what NEXUS and every portal agent
 * is doing now. Reads the project mirrors (kept by signed `agent.activity`
 * pushes) and, when a connected project's mirror is older than STALE_MS and its
 * manifest lists `<agent>_activity`, pulls that action with the project's own
 * key as a named person ("super memory runs as", else the viewer — never the key alone). Pulls are
 * cached, single-flight per project and time-boxed, so a slow portal never
 * holds the page: its state just shows "unreachable" once a pull fails.
 */

export const STALE_MS = 60_000;
const PULL_TIMEOUT_MS = 8_000;
const PULL_BUDGET_MS = 4_000;
const PULL_MAX_BYTES = 600_000;
export const FEED_MAX = 60;
/** At most this many rows of one agent in the merged feed, so no agent crowds the others out. */
export const FEED_PER_AGENT = 10;
/** The scheduler pulls every connected portal's activity at most this often (Agent Autonomy Standard). */
export const BACKGROUND_PULL_MS = 5 * 60_000;
const RECENT_MAX = 20;
const inFlight = new Map(); // projectId → promise
// A stored manifest without the agent's activity action is re-read from the
// portal at most this often (the portal may have been updated since it was
// connected), so the Network heals itself without an admin pressing re-sync.
export const MANIFEST_RETRY_MS = 10 * 60_000;
const manifestTried = new Map(); // projectId → last attempt (ms)

const clean = (s) => redact(String(s ?? ""), getSecretValues());
const ts = (v) => Date.parse(v || "") || 0;
const origin = (u) => {
  try {
    return new URL(u).origin;
  } catch {
    return null;
  }
};
const usable = (p) => p && p.enabled && p.status === "connected";

/**
 * Which of several projects that map to one portal agent the Network uses
 * (pure; higher wins, ties keep the first): usable first, then the one whose
 * manifest actually lists the agent's activity action, then the one connected
 * explicitly for this agent. Stops an older / duplicate connection (another
 * URL, an old key) from hiding the working plugin and showing "unreachable".
 */
export function pickScore(p, agent) {
  if (!p) return -1;
  const lists = (p.manifest?.actions || []).some((x) => x?.id === agent?.activityAction);
  return (usable(p) ? 4 : 0) + (lists ? 2 : 0) + (agent && p.portalAgentId === agent.id ? 1 : 0);
}

/**
 * Whose activity a portal answered with: "org" (everyone's) or "own" (only the
 * person named in X-IntelligenceOS-User, because that account cannot see the
 * whole portal). Anything else → null (the portal does not say).
 */
export const activityScope = (v) => (v === "own" || v === "org" ? v : null);

/** The portal's own reason from an error body (`{ error: "…" }` or `{ error: { message } }`), or "". */
const errorText = (data) => (typeof data?.error === "string" ? data.error : typeof data?.error?.message === "string" ? data.error.message : "");

/**
 * Why a pull was refused, in words: the portal's own `{ error }` when it sent
 * one; otherwise who answered (host + Server header) and the start of the
 * reply, so a 403 from a proxy / firewall in front of the portal is told apart
 * from one the portal itself sent.
 */
function refusal(res, data, url) {
  const why = errorText(data);
  if (why) return `HTTP ${res.status}: ${why}`;
  const server = String(res.headers?.server || "").slice(0, 40);
  const text = typeof data === "string" ? data.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  return `HTTP ${res.status} from ${url.host}${server ? ` (${server})` : ""}${text ? `: ${text}` : " with no reason — not the portal's own answer; check the web server / firewall in front of it"}`;
}

/**
 * GET `<agent>_activity` with the project key. Never throws; returns a pull record.
 * With "super memory runs as" set, the pull first names that person; if the
 * portal refuses them (403 — e.g. HRMS has no active account with that e-mail),
 * it retries once with the key alone, which portals with an org view (HRMS
 * mira_activity) answer for the whole organisation. Only when both are refused
 * is the pull an error — and the error carries the portal's own reason.
 */
export async function fetchActivity(project, action, { since = null, now = Date.now(), fetch: doFetch = safeFetch, viewerEmail = null, asEmail = null } = {}) {
  const at = new Date(now).toISOString();
  try {
    const url = new URL(project.baseUrl + action.path);
    url.searchParams.set("limit", "50");
    if (since) url.searchParams.set("since", since);
    const get = async (runAs) => {
      const res = await doFetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${projectKey(project)}`,
          Accept: "application/json",
          "User-Agent": USER_AGENT,
          "X-IntelligenceOS-Purpose": "agent-network",
          ...(runAs ? { [USER_HEADER]: runAs } : {}),
        },
        timeoutMs: PULL_TIMEOUT_MS,
        maxBytes: PULL_MAX_BYTES,
      });
      return { res, data: parseBody(res) };
    };
    // Always as a NAMED person — never the key alone (portals refuse that,
    // 403 USER_REQUIRED). The mirror is shared by every viewer, so the
    // admin-set "super memory runs as" email is asked first; without one, the
    // person looking at the Network (the portal answers with what THEY may see).
    // A background pull (scheduler) names the portal agent's owner first.
    const as = typeof asEmail === "string" && asEmail.includes("@") ? asEmail : null;
    const runAs = project.superMemoryRunAs || null;
    const viewer = typeof viewerEmail === "string" && viewerEmail.includes("@") ? viewerEmail : null;
    const who = as || runAs || viewer;
    if (!who) return { at, error: "No signed-in user to ask as. Open the Network while signed in, or set \"Super memory runs as\" for this project." };
    const { res, data } = await get(who);
    if (res.status < 200 || res.status >= 300) return { at, error: clean(refusal(res, data, url)).slice(0, 300) };
    if (!data || typeof data !== "object") return { at, error: clean(`HTTP ${res.status} from ${url.host}: the answer was not JSON`).slice(0, 300) };
    const baseUrl = project.baseUrl;
    return {
      at,
      baseUrl,
      scope: activityScope(data.scope),
      activities: (Array.isArray(data.recent) ? data.recent : []).slice(0, 100).map((a) => slimActivity(a, { baseUrl })).filter(Boolean),
      status: slimStatus(data.status, { at, source: "pull", baseUrl }),
      today: slimToday(data.today),
    };
  } catch (err) {
    return { at, error: clean(err?.message || "could not be reached").slice(0, 200) };
  }
}

/** True when this mirror needs a pull (pure). `maxAgeMs`: how old the freshest pull/status may be. */
export function needsPull(entry, now = Date.now(), maxAgeMs = STALE_MS) {
  const fresh = Math.max(ts(entry?.pull?.at), ts(entry?.status?.at));
  return now - fresh >= maxAgeMs;
}

async function pullOnce(project, action, entry, deps, asEmail = null) {
  if (inFlight.has(project.id)) return inFlight.get(project.id);
  const since = entry?.activity?.[0]?.at || null;
  const p = (async () => {
    try {
      const r = await (deps.fetchActivity || fetchActivity)(project, action, { since, now: deps.now(), viewerEmail: deps.viewerEmail || null, asEmail });
      await (deps.storePull || storePull)(project.id, r);
    } catch (err) {
      console.error("[network] pull failed:", err?.message);
    } finally {
      inFlight.delete(project.id);
    }
  })();
  inFlight.set(project.id, p);
  return p;
}

const RUN_STATE = { queued: "started", running: "started", waiting_approval: "waiting", succeeded: "done", cancelled: "done", failed: "failed", timed_out: "failed" };
const RUN_VERB = { started: "is running", waiting: "is waiting for approval", done: "finished", failed: "failed" };

/** NEXUS's own activity, from its runs (pure). */
export function nexusFromRuns(runs = [], now = Date.now()) {
  const activity = runs.slice(0, RECENT_MAX * 2).map((r) => {
    const state = RUN_STATE[r.status] || "done";
    return {
      id: `run:${r.id}`,
      kind: "run",
      state,
      title: scrubText(`Agent “${r.agentName || "agent"}” ${RUN_VERB[state]}${r.status === "cancelled" ? " (cancelled)" : ""}`),
      ref: r.id,
      count: null,
      durationMs: r.startedAt && r.finishedAt ? Math.max(0, ts(r.finishedAt) - ts(r.startedAt)) : null,
      actorRole: null,
      startedAt: r.startedAt || r.createdAt || null,
      endedAt: r.finishedAt || null,
      at: r.finishedAt || r.startedAt || r.createdAt || null,
      link: `/runs/${r.id}`,
    };
  });
  const working = activity.filter((a) => a.state === "started" && runs.find((r) => r.id === a.ref && ACTIVE_STATUSES.includes(r.status)));
  const waiting = runs.filter((r) => r.status === "waiting_approval").length;
  const lastAt = ts(activity[0]?.at);
  const active = lastAt && now - lastAt >= 0 && now - lastAt < ACTIVE_MAX_MS;
  return {
    state: working.length ? "working" : waiting ? "waiting" : active ? "active" : "idle",
    workingNow: working.slice(0, 5),
    waitingConfirmations: waiting,
    today: todayCounts(activity, now),
    recent: activity.slice(0, RECENT_MAX),
    lastActivityAt: activity[0]?.at || null,
  };
}

/** One portal agent's node (pure). */
export function portalNode(agent, project, entry, memPortal, now = Date.now()) {
  const base = {
    id: agent.id,
    persona: agent.persona,
    meaning: agent.meaning,
    portal: agent.portal,
    role: agent.role,
    color: agent.color,
    avatar: agent.avatar,
  };
  if (!project) return { ...base, connected: false, state: "offline", workingNow: [], waitingConfirmations: 0, today: null, recent: [], connectUrl: "/connectors" };
  const ids = new Set((project.manifest?.actions || []).map((a) => a.id));
  const ring = (entry?.activity || []).filter((a) => !isPlainRead(a));
  const state = usable(project) ? effectiveState(entry, now) : "offline";
  const pulledToday = entry?.today && now - ts(entry.today.at) < STALE_MS * 10 ? entry.today : null;
  const { at: _at, ...today } = pulledToday || todayCounts(ring, now);
  return {
    ...base,
    connected: true,
    enabled: !!project.enabled,
    projectId: project.id,
    projectName: project.name,
    portalUrl: origin(project.baseUrl),
    supportsActivity: ids.has(agent.activityAction),
    // The portal offers its agent's other branded actions but this key's
    // manifest has none of them: the key, not the portal, is what's missing.
    agentActionsMissing: ![agent.askAction, agent.brainAction, agent.memoryAction, agent.activityAction].some((x) => ids.has(x)),
    manifestSyncedAt: project.manifest?.fetchedAt || project.syncedAt || null,
    // Agent Owner Standard: the portal agent's named approver (+ backup), from its manifest. null = not published yet.
    owner: project.manifest?.agentOwner?.owner || null,
    backup: project.manifest?.agentOwner?.backup || null,
    state,
    workingNow: (entry?.status?.workingNow?.length && state === "working" ? entry.status.workingNow : workingNow(ring, now)).slice(0, 5),
    waitingConfirmations: entry?.status?.waitingConfirmations || 0,
    // Agent Autonomy Standard §3.2 (null when the portal does not send them yet).
    waitingForOwner: entry?.status?.waitingForOwner ?? null,
    oldestWaitingAt: entry?.status?.oldestWaitingAt || null,
    missionHealth: entry?.status?.missionHealth || null,
    confirmUrl: entry?.status?.confirmUrl || null,
    lastActivityAt: entry?.status?.lastActivityAt || ring[0]?.at || null,
    statusAt: entry?.status?.at || null,
    pull: entry?.pull || null,
    // "own": the portal only returned the "runs as" account's activity, so the
    // node can look idle while others use the agent. The drawer warns about it.
    activityScope: activityScope(entry?.pull?.scope),
    today,
    recent: ring.slice(0, RECENT_MAX),
    memory: memPortal
      ? { status: memPortal.status, fetchedAt: memPortal.fetchedAt || null, portalBuiltAt: memPortal.portalBuiltAt || null }
      : null,
  };
}

/**
 * Merged "What's happening now" feed, newest first (pure): at most
 * FEED_PER_AGENT rows per agent (so one busy agent cannot crowd the others
 * out), plain IntelligenceOS reads dropped, FEED_MAX rows in all.
 */
export function buildFeed(nodes) {
  const out = [];
  for (const n of nodes) {
    const mine = (n.recent || []).filter((a) => !isPlainRead(a)).sort((x, y) => ts(y.at) - ts(x.at)).slice(0, FEED_PER_AGENT);
    for (const a of mine) out.push({ ...a, persona: n.persona, agentId: n.id, color: n.color, avatar: n.avatar });
  }
  return out.sort((x, y) => ts(y.at) - ts(x.at)).slice(0, FEED_MAX);
}

/** Which connected project belongs to which portal agent (a usable one wins). Pure. */
export function projectsByAgent(list) {
  const byAgent = new Map();
  for (const p of list || []) {
    const a = portalAgentFor(p);
    if (!a) continue;
    const cur = byAgent.get(a.id);
    if (!cur || pickScore(p, a) > pickScore(cur, a)) byAgent.set(a.id, p);
  }
  return byAgent;
}

/** The portal's activity action from its manifest (read GET), or null. Pure. */
const activityActionOf = (p, a) => (p?.manifest?.actions || []).find((x) => x.id === a.activityAction && x.risk === "read" && x.method === "GET") || null;

/**
 * Who a background pull asks as (pure): the portal agent's owner from its
 * manifest when it has an email, else the project's "super memory runs as"
 * (fetchActivity falls back to it). null = runs-as only.
 */
export const backgroundPullEmail = (p) => p?.manifest?.agentOwner?.owner?.email || null;

/**
 * Scheduler side (Agent Autonomy Standard): pulls every connected portal's
 * `<agent>_activity` whose mirror is older than BACKGROUND_PULL_MS, so the
 * Network's feed and status do not depend on someone having the page open.
 * Never throws. deps (tests): { listProjects, readMirrors, fetchActivity, storePull, now }.
 */
export async function backgroundPull(deps = {}) {
  const d = { now: Date.now, ...deps };
  const out = { pulled: [], skipped: [] };
  try {
    const list = await (d.listProjects || listProjects)();
    const mirrors = await (d.readMirrors || readMirrors)();
    const pulls = [];
    for (const [agentId, p] of projectsByAgent(list)) {
      if (!usable(p)) continue;
      const a = PORTAL_AGENTS.find((x) => x.id === agentId);
      const action = activityActionOf(p, a);
      if (!action) {
        out.skipped.push({ projectId: p.id, reason: "no activity action" });
        continue;
      }
      if (!needsPull(mirrors[p.id], d.now(), BACKGROUND_PULL_MS)) continue;
      const as = backgroundPullEmail(p);
      if (!as && !p.superMemoryRunAs) {
        out.skipped.push({ projectId: p.id, reason: "no owner email and no \"super memory runs as\"" });
        continue;
      }
      out.pulled.push(p.id);
      pulls.push(pullOnce(p, action, mirrors[p.id], d, as));
    }
    await Promise.allSettled(pulls);
  } catch (err) {
    console.error("[network] background pull failed:", err?.message);
  }
  return out;
}

/**
 * The whole network for one person. deps (tests): { listProjects, readMirrors,
 * readSuperMemory, listRuns, fetchActivity, storePull, now, budgetMs }.
 */
export async function buildNetwork({ actor }, deps = {}) {
  const d = { now: Date.now, viewerEmail: actor?.email || null, ...deps };
  const list = await (d.listProjects || listProjects)();
  let mirrors = await (d.readMirrors || readMirrors)();

  // Which connected project belongs to which portal agent (a usable one wins).
  const byAgent = projectsByAgent(list);

  // Stale manifests: re-read once (throttled) when the activity action is missing.
  const refresh = d.refreshManifest || (deps.listProjects ? null : refreshManifest);
  if (refresh) {
    const stale = [];
    for (const a of PORTAL_AGENTS) {
      const p = byAgent.get(a.id);
      if (!usable(p) || (p.manifest?.actions || []).some((x) => x?.id === a.activityAction)) continue;
      const last = manifestTried.get(p.id) || 0;
      if (d.now() - last < MANIFEST_RETRY_MS) continue;
      manifestTried.set(p.id, d.now());
      stale.push(
        Promise.resolve(refresh(p.id))
          .then((np) => np && np.manifest && byAgent.set(a.id, np))
          .catch(() => {}),
      );
    }
    if (stale.length) await Promise.race([Promise.allSettled(stale), new Promise((r) => setTimeout(r, d.budgetMs ?? PULL_BUDGET_MS))]);
  }

  const pulls = [];
  for (const a of PORTAL_AGENTS) {
    const p = byAgent.get(a.id);
    if (!usable(p)) continue;
    const action = activityActionOf(p, a);
    if (!action) continue;
    if (!needsPull(mirrors[p.id], d.now())) continue;
    pulls.push(pullOnce(p, action, mirrors[p.id], d));
  }
  if (pulls.length) {
    await Promise.race([Promise.allSettled(pulls), new Promise((r) => setTimeout(r, d.budgetMs ?? PULL_BUDGET_MS))]);
    mirrors = await (d.readMirrors || readMirrors)();
  }

  let mem = null;
  try {
    mem = await (d.readSuperMemory || readSuperMemory)();
  } catch {
    mem = null;
  }
  let runs = [];
  try {
    runs = await (d.listRuns || listRuns)(actor, { limit: 200 });
  } catch {
    runs = [];
  }

  const now = d.now();
  const agents = PORTAL_AGENTS.map((a) => {
    const p = byAgent.get(a.id) || null;
    return portalNode(a, p, p ? mirrors[p.id] : null, p ? mem?.portals?.[p.id] : null, now);
  });
  const nexus = {
    id: "nexus",
    persona: SUPER_AGENT.name,
    meaning: SUPER_AGENT.meaning,
    portal: "IntelligenceOS",
    role: SUPER_AGENT.role,
    color: SUPER_AGENT.color,
    avatar: SUPER_AGENT.avatar,
    connected: true,
    ...nexusFromRuns(runs, now),
    memory: mem ? { status: mem.builtAt ? "ok" : "none", fetchedAt: mem.builtAt || null, portalBuiltAt: null } : null,
  };
  return {
    generatedAt: new Date(now).toISOString(),
    nexus,
    agents,
    feed: buildFeed([nexus, ...agents]),
    counts: {
      connected: agents.filter((a) => a.connected).length,
      working: [nexus, ...agents].filter((a) => a.state === "working").length,
      waiting: [nexus, ...agents].reduce((n, a) => n + (a.waitingConfirmations || 0), 0),
    },
  };
}

const TOOL_RECENT = 5;
const TOOL_WORKING = 3;

/** Bounded summary for the NEXUS `agents_activity` tool (pure). Titles are already scrubbed. */
export function summarizeForTool(network, { persona = null } = {}) {
  const want = persona ? String(persona).trim().toLowerCase() : null;
  const pick = (n) => ({
    persona: n.persona,
    portal: n.portal,
    connected: !!n.connected,
    state: n.state,
    workingNow: (n.workingNow || []).slice(0, TOOL_WORKING).map((a) => scrubText(a.title)),
    waitingConfirmations: n.waitingConfirmations || 0,
    ...(n.waitingForOwner != null ? { waitingForOwner: n.waitingForOwner, oldestWaitingAt: n.oldestWaitingAt || null } : {}),
    ...(n.missionHealth ? { missionHealth: n.missionHealth } : {}),
    today: n.today || null,
    lastActivityAt: n.lastActivityAt || null,
    recent: (n.recent || []).slice(0, TOOL_RECENT).map((a) => ({ at: a.at, kind: a.kind, state: a.state, title: scrubText(a.title) })),
    ...(n.activityScope === "own" ? { note: `Only the "runs as" account's own ${n.persona} activity is visible; others' use of ${n.persona} is not shown.` } : {}),
    ...(n.pull?.error ? { note: "Last check could not reach this portal." } : {}),
    ...(n.connected ? {} : { note: "Not connected to IntelligenceOS." }),
  });
  const all = [network.nexus, ...network.agents].filter((n) => !want || n.persona.toLowerCase() === want || n.id === want);
  return { generatedAt: network.generatedAt, agents: all.map(pick) };
}
