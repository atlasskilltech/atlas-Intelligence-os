/**
 * Agent live activity (docs/AGENT_ACTIVITY.md, spec C3/C4/C5) — the PURE rules.
 * No I/O, no server-only imports: the project mirror (projectEvents.applyEvent),
 * the network view and the NEXUS `agents_activity` tool all go through here,
 * so a pushed `agent.activity` event and a pulled `<agent>_activity` answer
 * land in the same shape.
 *
 * Rules
 *   - A ring of at most RING_MAX activities per project, newest first.
 *   - Deduped by activity id; a `done`/`failed` row with the same `ref` as an
 *     open `started` row REPLACES it (one row per ref, keeping startedAt).
 *   - Titles are scrubbed again here (emails, 6+ digit runs, Aadhaar / PAN,
 *     phone numbers): a portal bug must never put a personal value on screen.
 *   - Status: push and pull are merged "newer wins" by their `at` stamp.
 */

export const RING_MAX = 200;
export const WORKING_MAX_MS = 30 * 60_000;
/** An agent whose newest activity is younger than this shows "active" (Agent Autonomy Standard). */
export const ACTIVE_MAX_MS = 15 * 60_000;
export const KINDS = ["ask", "proposal", "action", "mission", "workflow", "brain", "memory", "alert", "intos", "run"];
export const STATES = ["started", "done", "failed", "waiting"];
export const STATUS_STATES = ["working", "active", "waiting", "idle"];

const str = (v, n) => (v == null ? "" : String(v)).slice(0, n);
const iso = (v) => {
  const t = Date.parse(v || "");
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const int = (v, max = 1_000_000) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : null;
};

/** Drops personal values from a free-text line (emails, phones, IDs, long numbers). */
export function scrubText(s, max = 140) {
  return String(s ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/(?<![\w])(?:\+?\d[\d\s().-]{6,}\d)(?![\w])/g, (m) => (m.replace(/\D/g, "").length >= 8 && !/^\d{4}-\d{2}-\d{2}$/.test(m.trim()) ? "[number]" : m))
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, "[id]")
    .replace(/\d{6,}/g, "[number]") // 6+: application / employee numbers too (spec minimum is 8)
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}

/** A same-site https link (or local 127.0.0.1 for tests), else null. */
export function safeLink(url, baseUrl) {
  if (typeof url !== "string" || !url || !baseUrl) return null;
  try {
    const origin = new URL(baseUrl).origin;
    const u = new URL(url, origin);
    if (u.origin !== origin) return null;
    if (u.protocol !== "https:" && u.hostname !== "127.0.0.1") return null;
    return u.toString().slice(0, 500);
  } catch {
    return null;
  }
}

/** One activity row, bounded and scrubbed. Returns null for junk. */
export function slimActivity(a, { baseUrl = null } = {}) {
  if (!a || typeof a !== "object") return null;
  const id = str(a.id, 80);
  if (!id) return null;
  const state = STATES.includes(a.state) ? a.state : "done";
  const kind = KINDS.includes(a.kind) ? a.kind : "action";
  return {
    id,
    kind,
    state,
    title: scrubText(a.title) || `${kind} ${state}`,
    ref: str(a.ref, 80) || null,
    count: int(a.count),
    durationMs: int(a.durationMs, 7 * 24 * 3600_000),
    actorRole: scrubText(a.actorRole, 40) || null,
    startedAt: iso(a.startedAt),
    endedAt: iso(a.endedAt),
    at: iso(a.endedAt) || iso(a.startedAt) || iso(a.at) || null,
    link: safeLink(a.link, baseUrl),
  };
}

const ts = (a) => Date.parse(a?.at || a?.endedAt || a?.startedAt || "") || 0;

/**
 * Adds activities to a ring (pure). Dedupes by id, pairs started→done by ref,
 * keeps newest first, bounded to RING_MAX.
 */
export function addActivities(ring, incoming, opts = {}) {
  let out = Array.isArray(ring) ? [...ring] : [];
  for (const raw of Array.isArray(incoming) ? incoming : [incoming]) {
    const a = slimActivity(raw, opts);
    if (!a) continue;
    const sameId = out.findIndex((x) => x.id === a.id);
    if (sameId >= 0) {
      // Same delivery twice (push + pull): keep whichever is further along.
      if (out[sameId].state === "started" && a.state !== "started") out[sameId] = { ...a, startedAt: a.startedAt || out[sameId].startedAt };
      continue;
    }
    if (a.ref && a.state !== "started") {
      const open = out.findIndex((x) => x.ref === a.ref && x.state === "started");
      if (open >= 0) {
        const started = out[open];
        out.splice(open, 1);
        out.push({ ...a, startedAt: a.startedAt || started.startedAt || started.at, durationMs: a.durationMs ?? (ts(a) && ts(started) ? Math.max(0, ts(a) - ts(started)) : null) });
        continue;
      }
    }
    if (a.ref && a.state === "started" && out.some((x) => x.ref === a.ref && x.state !== "started" && ts(x) >= ts(a))) continue; // done already seen
    out.push(a);
  }
  out.sort((x, y) => ts(y) - ts(x));
  if (out.length > RING_MAX) out = out.slice(0, RING_MAX);
  return out;
}

/** `started` rows < 30 min old with no done/failed for the same ref. */
export function workingNow(ring, now = Date.now()) {
  return (ring || []).filter((a) => a.state === "started" && now - ts(a) < WORKING_MAX_MS);
}

/** IST day counts from a ring. */
export function todayCounts(ring, now = Date.now()) {
  const day = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(t));
  const today = day(now);
  const c = { asks: 0, proposals: 0, actions: 0, missions: 0, failures: 0 };
  for (const a of ring || []) {
    const t = ts(a);
    if (!t || day(t) !== today) continue;
    if (a.state === "failed") c.failures += 1;
    if (a.kind === "ask" || a.kind === "intos") c.asks += Math.max(1, a.count || 1);
    else if (a.kind === "proposal") c.proposals += 1;
    else if (a.kind === "action") c.actions += 1;
    else if (a.kind === "mission" || a.kind === "run") c.missions += 1;
  }
  return c;
}

/** A portal-sent status (push or pull), bounded. */
export function slimStatus(s, { at = null, source = "push", baseUrl = null } = {}) {
  if (!s || typeof s !== "object") return null;
  const working = Array.isArray(s.workingNow) ? s.workingNow.slice(0, 20).map((a) => slimActivity(a, { baseUrl })).filter(Boolean) : [];
  const waiting = int(s.waitingConfirmations, 100_000) ?? 0;
  const state = STATUS_STATES.includes(s.state) ? s.state : working.length ? "working" : waiting > 0 ? "waiting" : "idle";
  const forOwner = int(s.waitingForOwner, 100_000);
  return {
    state,
    workingNow: working,
    waitingConfirmations: waiting,
    // Agent Autonomy Standard §3.2: agent-originated live items waiting for the OWNER, and the oldest wait.
    waitingForOwner: forOwner,
    oldestWaitingAt: iso(s.oldestWaitingAt),
    missionHealth: slimMissionHealth(s.mission_health || s.missionHealth),
    lastActivityAt: iso(s.lastActivityAt),
    confirmUrl: safeLink(s.confirmUrl || s.confirm_url, baseUrl),
    at: iso(at) || new Date().toISOString(),
    source,
  };
}

/** `mission_health` ({ lastDailyRunAt, lastDailyOk, missionsEnabled }), bounded; null when absent. */
export function slimMissionHealth(m) {
  if (!m || typeof m !== "object") return null;
  const ok = typeof m.lastDailyOk === "boolean" ? m.lastDailyOk : null;
  return { lastDailyRunAt: iso(m.lastDailyRunAt), lastDailyOk: ok, missionsEnabled: int(m.missionsEnabled, 10_000) };
}

/** Push vs pull: the newer status wins (ties go to the incoming one). */
export function mergeStatus(current, incoming) {
  if (!incoming) return current || null;
  if (!current) return incoming;
  return (Date.parse(incoming.at) || 0) >= (Date.parse(current.at) || 0) ? incoming : current;
}

/** Today counts a portal reported (pull answer), bounded. */
export function slimToday(t) {
  if (!t || typeof t !== "object") return null;
  return Object.fromEntries(["asks", "proposals", "actions", "missions", "failures"].map((k) => [k, int(t[k]) ?? 0]));
}

/** Newest activity time of a mirror: its newest real (not plain-read) row or the status' lastActivityAt (ms, 0 = none). Pure. */
export function lastActivityMs(entry) {
  const head = (entry?.activity || []).find((a) => !isPlainRead(a));
  return Math.max(ts(head), Date.parse(entry?.status?.lastActivityAt || "") || 0);
}

/**
 * The state shown on the network for one connected portal, from its mirror:
 * "unreachable" when the last pull failed and nothing fresher was pushed,
 * "working" when the portal said so in the last 30 min or the ring proves it,
 * "waiting" when live proposals wait for a person (portals count only live,
 * unexpired items), "active" when its newest activity is under 15 min old,
 * else "idle". Pure.
 */
export function effectiveState(entry, now = Date.now()) {
  const status = entry?.status || null;
  const statusAt = Date.parse(status?.at || "") || 0;
  const pullAt = Date.parse(entry?.pull?.at || "") || 0;
  if (entry?.pull?.error && pullAt >= statusAt) return "unreachable";
  if (status?.state === "working" && now - statusAt < WORKING_MAX_MS) return "working";
  if (workingNow(entry?.activity, now).length) return "working";
  if ((status?.waitingConfirmations || 0) > 0) return "waiting";
  const last = lastActivityMs(entry);
  if (last && now - last >= 0 && now - last < ACTIVE_MAX_MS) return "active";
  return "idle";
}

const READ_WORDS = /\b(read|reads|reading|fetch|fetched|fetches|pull|pulled|pulls|view|viewed|opened|requested|served|looked up)\b/i;
const READ_OBJECTS = /\b(brain|memory|activity|manifest|health)\b/i;
const BY_INTOS = /intelligence\s*-?\s*os|\bintos\b|\bnexus\b/i;

/**
 * A plain read of the agent by IntelligenceOS (brain / memory / activity /
 * manifest / health) — not work (Agent Autonomy Standard §3.3). Portals should
 * no longer send these; any that still arrive are kept out of the feed. Pure.
 */
export function isPlainRead(a) {
  if (!a || a.kind === "ask" || a.kind === "proposal" || a.kind === "action" || a.kind === "mission") return false;
  const t = String(a.title || "");
  if (!READ_OBJECTS.test(t) || !READ_WORDS.test(t)) return false;
  return a.kind === "intos" || a.kind === "brain" || a.kind === "memory" || BY_INTOS.test(t);
}
