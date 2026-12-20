import "server-only";
import { readJson, updateJson } from "../storage/jsonFile.js";
import { parseBody } from "../connectors/http/parseBody.js";
import { safeFetch } from "../connectors/http/safeFetch.js";
import { USER_AGENT, getProject, listProjects, projectKey, refreshManifest } from "../connectors/projects/projectRepo.js";
import { bareAddress } from "./emailLogStore.js";

/**
 * Email block list (ATLAS Email Log & Block List contract v1, parts 2 + 4).
 *
 * One list for the whole ATLAS estate: an address on it receives NO email from
 * ANY portal (agent, system and external mail alike). The list lives here
 * (`email-blocklist.json`) and is PUSHED to every connected portal whose
 * manifest advertises `emailBlocklist: { push }`:
 *   POST <baseUrl><push>  (project key, as for every other call)
 *   { version, blocked: [{ email, reason, by, at }] }  — replaces the portal's list.
 * Every add / remove pushes; a (re)connect and "Push block list now" push too.
 * Pushes never throw; each portal's last outcome is kept and shown.
 */

const FILE = "email-blocklist.json";
const EMPTY = { version: null, blocked: [], seeds: {}, pushes: {} };
export const MAX_BLOCKED = 5000;
const TIMEOUT_MS = 10_000;

// Owner instruction (Dec 2026): a one-time seed. The flag stays after the run,
// so removing these addresses later is final — they are never added back.
export const SEED_ID = "thakkar_owner_request_v1";
export const SEED_EMAILS = ["heena.thakkar@atlasuniversity.edu.in", "hina.thakkar@atlasuniversity.edu.in"];
export const SEED_REASON = "Blocked at owner's request";

const now = () => new Date().toISOString();
const str = (v, n) => (v == null ? "" : String(v)).replace(/[\r\n\t]+/g, " ").trim().slice(0, n);

export class BlocklistError extends Error {
  constructor(message, status = 400, fields) {
    super(message);
    this.publicMessage = message;
    this.status = status;
    this.type = status === 403 ? "forbidden" : status === 404 ? "not_found" : "validation";
    this.fields = fields;
  }
}

export function requireAdmin(actor) {
  if (actor?.role !== "admin") throw new BlocklistError("Only administrators can see the email log and change the block list.", 403);
}

const actorLabel = (actor) => str(actor?.email || actor?.name || "admin", 200);

/** Projects that take the block list and can be called now. */
export const blocklistPushable = (p) => !!p?.manifest?.emailBlocklist?.push && p.enabled && p.status === "connected";

/** The list as the portals receive it. Pure. */
export function pushBody(data) {
  return {
    version: data?.version || now(),
    blocked: (data?.blocked || []).map((b) => ({ email: b.email, reason: b.reason || "", by: b.by || "", at: b.at || "" })),
  };
}

/** Adds the owner's one-time seed if it never ran. Returns true when it ran now. */
export async function ensureSeeded() {
  return updateJson(FILE, EMPTY, (data) => {
    const cur = { ...EMPTY, ...(data || {}) };
    if (cur.seeds?.[SEED_ID]) return { value: undefined, result: false };
    const at = now();
    const blocked = [...(cur.blocked || [])];
    for (const email of SEED_EMAILS) {
      if (!blocked.some((b) => b.email === email)) blocked.push({ email, reason: SEED_REASON, by: "system", at });
    }
    return { value: { ...cur, blocked, version: at, seeds: { ...(cur.seeds || {}), [SEED_ID]: at } }, result: true };
  });
}

/** Reads the list (running the one-time seed first; a seed that ran is pushed in the background). */
export async function readBlocklist({ push = true } = {}) {
  let seeded = false;
  try {
    seeded = await ensureSeeded();
  } catch (err) {
    console.error("[email-blocklist] seed failed:", str(err?.message, 200));
  }
  if (seeded && push) schedulePush();
  const data = await readJson(FILE, EMPTY);
  return { ...EMPTY, ...(data || {}) };
}


/*
 * A portal's manifest is saved when the plugin is connected (or synced). A portal
 * connected BEFORE it started offering the block list keeps a manifest without
 * `emailBlocklist`, and would read "not supported" for ever. So the hub re-reads
 * the manifest of every connected portal that does not take the list yet: when the
 * page opens, on "Check again / Push now", and every 30 minutes. A re-read is
 * throttled per portal (CHECK_EVERY_MS) unless forced, and its outcome is kept in
 * memory so the page can say WHY a portal does not take the list.
 */
const CHECK_EVERY_MS = 10 * 60_000;
const PAGE_WAIT_MS = 5_000;
const checks = new Map(); // projectId -> { at, outcome: "old" | "unreachable" | "ok" }

/** Re-reads manifests of connected portals lacking the block list. Returns ids that now take it. Never throws. */
export async function refreshStaleManifests({ force = false } = {}) {
  try {
    const t = Date.now();
    const stale = (await listProjects()).filter(
      (p) => p.enabled && !p.manifest?.emailBlocklist?.push && (force || !checks.has(p.id) || t - checks.get(p.id).at > CHECK_EVERY_MS),
    );
    const results = await Promise.all(
      stale.map(async (p) => {
        checks.set(p.id, { at: t, outcome: checks.get(p.id)?.outcome || "old" });
        const fresh = await refreshManifest(p.id).catch(() => null);
        const outcome = !fresh ? "unreachable" : fresh.manifest?.emailBlocklist?.push ? "ok" : "old";
        checks.set(p.id, { at: Date.now(), outcome });
        return outcome === "ok" ? p.id : null;
      }),
    );
    const now_ = results.filter(Boolean);
    if (now_.length) await pushBlocklist({ projectIds: now_ });
    return now_;
  } catch (err) {
    console.error("[email-blocklist] manifest re-check failed:", str(err?.message, 200));
    return [];
  }
}

/** { version, blocked, portals: [{ id, name, supported, connected, push, check }] } for the page. */
export async function blocklistStatus(actor, { recheck = true, force = false } = {}) {
  requireAdmin(actor);
  // Pick up portals updated since they were connected; never hold the page longer than PAGE_WAIT_MS.
  if (recheck) await Promise.race([refreshStaleManifests({ force }), new Promise((r) => setTimeout(r, force ? 20_000 : PAGE_WAIT_MS))]);
  const data = await readBlocklist();
  let projects = [];
  try {
    projects = await listProjects();
  } catch {
    projects = [];
  }
  const portals = projects.map((p) => ({
    id: p.id,
    name: p.name,
    supported: !!p.manifest?.emailBlocklist?.push,
    connected: !!(p.enabled && p.status === "connected"),
    push: data.pushes?.[p.id] || null,
    check: checks.get(p.id) ? { at: new Date(checks.get(p.id).at).toISOString(), outcome: checks.get(p.id).outcome } : null,
  }));
  const blocked = [...data.blocked].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.email.localeCompare(b.email)));
  return { version: data.version, blocked, portals };
}

export async function addBlocked(actor, { email, reason } = {}) {
  requireAdmin(actor);
  const addr = bareAddress(String(email || ""));
  if (!addr) throw new BlocklistError("Enter a valid email address.", 400, { email: "Enter a valid email address." });
  const why = str(reason, 300);
  const result = await updateJson(FILE, EMPTY, (data) => {
    const cur = { ...EMPTY, ...(data || {}) };
    const blocked = [...(cur.blocked || [])];
    const existing = blocked.find((b) => b.email === addr);
    if (existing) return { value: undefined, result: { entry: existing, added: false } };
    if (blocked.length >= MAX_BLOCKED) throw new BlocklistError(`The block list is full (${MAX_BLOCKED} addresses).`);
    const entry = { email: addr, reason: why, by: actorLabel(actor), at: now() };
    blocked.push(entry);
    return { value: { ...cur, blocked, version: entry.at }, result: { entry, added: true } };
  });
  const pushes = result.added ? await pushBlocklist() : [];
  return { ...result, pushes };
}

export async function removeBlocked(actor, email) {
  requireAdmin(actor);
  const addr = bareAddress(String(email || "")) || String(email || "").trim().toLowerCase();
  const removed = await updateJson(FILE, EMPTY, (data) => {
    const cur = { ...EMPTY, ...(data || {}) };
    const blocked = (cur.blocked || []).filter((b) => b.email !== addr);
    if (blocked.length === (cur.blocked || []).length) return { value: undefined, result: false };
    return { value: { ...cur, blocked, version: now() }, result: true };
  });
  if (!removed) throw new BlocklistError("That address is not on the block list.", 404);
  return { removed: true, pushes: await pushBlocklist() };
}

async function send(p, body) {
  try {
    const res = await safeFetch(`${p.baseUrl}${p.manifest.emailBlocklist.push}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${projectKey(p)}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": USER_AGENT,
      },
      body: JSON.stringify(body),
      timeoutMs: TIMEOUT_MS,
      maxBytes: 100_000,
    });
    const data = parseBody(res);
    if (res.status >= 200 && res.status < 300) {
      const count = Number.isFinite(Number(data?.count)) ? Number(data.count) : body.blocked.length;
      return { ok: true, error: null, count };
    }
    const why = typeof data?.error === "string" ? data.error : typeof data?.error?.message === "string" ? data.error.message : "";
    return { ok: false, error: `${p.name} answered HTTP ${res.status}${why ? `: ${str(why, 200)}` : ""}.`, count: null };
  } catch (err) {
    return { ok: false, error: `Could not reach ${p.name}: ${str(err?.message, 200)}`, count: null };
  }
}

/**
 * Sends the list to every connected portal that takes it (or only `projectIds`).
 * Returns [{ projectId, name, ok, error, count }]. Never throws.
 */
export async function pushBlocklist({ projectIds = null } = {}) {
  try {
    const data = await readBlocklist({ push: false });
    const body = pushBody(data);
    const projects = (await listProjects()).filter((p) => blocklistPushable(p) && (!projectIds || projectIds.includes(p.id)));
    const results = await Promise.all(
      projects.map(async (p) => {
        const r = await send(p, body);
        return { projectId: p.id, name: p.name, ...r };
      }),
    );
    if (results.length) {
      const at = now();
      await updateJson(FILE, EMPTY, (cur) => {
        const pushes = { ...(cur?.pushes || {}) };
        for (const r of results) {
          const prev = pushes[r.projectId] || {};
          pushes[r.projectId] = {
            at,
            ok: r.ok,
            error: r.error,
            count: r.ok ? r.count : (prev.count ?? null),
            version: r.ok ? body.version : prev.version || null,
            lastOkAt: r.ok ? at : prev.lastOkAt || null,
          };
        }
        return { value: { ...EMPTY, ...(cur || {}), pushes }, result: null };
      });
    }
    return results;
  } catch (err) {
    console.error("[email-blocklist] push failed:", str(err?.message, 200));
    return [];
  }
}

/** After a portal (re)connects: push to it alone. Never throws. */
export async function pushBlocklistTo(projectId) {
  try {
    const p = await getProject(projectId);
    if (!blocklistPushable(p)) return null;
    const [r] = await pushBlocklist({ projectIds: [projectId] });
    return r || null;
  } catch {
    return null;
  }
}

let pending = null;
/** Background push, coalesced. */
export function schedulePush() {
  if (pending) return pending;
  pending = new Promise((r) => setTimeout(r, 50))
    .then(() => pushBlocklist())
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Server start: run the one-time seed (pushing it when it ran). Never throws. */
let timer = null;
export async function startEmailBlocklist() {
  if (!timer) {
    timer = setInterval(() => refreshStaleManifests(), 30 * 60_000);
    timer.unref?.();
  }
  try {
    if (await ensureSeeded()) await pushBlocklist();
    await refreshStaleManifests({ force: true });
  } catch (err) {
    console.error("[email-blocklist] start failed:", str(err?.message, 200));
  }
}
