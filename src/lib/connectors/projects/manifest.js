import { z } from "zod";

/**
 * ATLAS Agent API manifest (docs/AGENT_API_SPEC.md) — what a project key allows.
 * A project returns it from GET <baseUrl>/manifest. This module validates it and
 * applies IntelligenceOS's own safety rules on top (pure, no I/O):
 *   - "destructive" actions are never imported
 *   - POST actions are always treated as "write" (approval), whatever they claim
 *   - GET actions can't take a body
 */

export const SPEC_VERSION = "atlas-agent-api/1";
export const MAX_ACTIONS = 150; // the largest portal (Dashboard) lists ~103 since §2d

const KEY_RE = /^[a-z][a-z0-9_]{1,59}$/;
const PARAM_RE = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/;
const PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_]{0,59})\}/g;
const PATH_RE = /^\/[A-Za-z0-9\-._~/{}:@]*$/;

export const placeholders = (path) => [...String(path).matchAll(PLACEHOLDER_RE)].map((m) => m[1]);

const paramSchema = z.object({
  name: z.string().regex(PARAM_RE),
  in: z.enum(["path", "query", "body"]).default("query"),
  type: z.enum(["string", "number", "integer", "boolean"]).default("string"),
  required: z.boolean().default(false),
  description: z.string().max(300).default(""),
  enum: z.array(z.string().max(100)).max(50).optional(),
});

const actionSchema = z.object({
  id: z.string().regex(KEY_RE),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(1000).default(""),
  method: z.enum(["GET", "POST"]),
  path: z.string().max(300).regex(PATH_RE),
  risk: z.enum(["read", "write", "destructive"]).default("write"),
  params: z.array(paramSchema).max(30).default([]),
});

const manifestSchema = z.object({
  spec: z.literal(SPEC_VERSION),
  project: z.object({ name: z.string().trim().min(1).max(100), version: z.string().max(40).optional() }),
  key: z
    .object({
      name: z.string().max(100).optional(),
      // Display-only label: clip a long one rather than refuse the whole manifest.
      access: z.preprocess((v) => (typeof v === "string" ? v.slice(0, 60) : v), z.string().max(60).optional()),
      expiresAt: z.string().max(40).nullable().optional(),
    })
    .default({}),
  actions: z.array(z.unknown()).max(MAX_ACTIONS),
  // Two-way projects (ATLAS CRM, Career Services): where IntelligenceOS registers
  // its callback so the project's agent events reach it. Optional; anything
  // malformed here is ignored rather than refusing the whole manifest.
  events: z.unknown().optional(),
  // §2c: where IntelligenceOS pushes its own agents that use this project.
  intosAgents: z.unknown().optional(),
  // Agent Owner Standard: `agent.owner` / `agent.backup` = { name, email } (optional).
  agent: z.unknown().optional(),
  // Email Log & Block List contract v1: where IntelligenceOS pushes the block list,
  // and the event the portal sends for every email. Optional; malformed → ignored.
  emailBlocklist: z.unknown().optional(),
  emailLog: z.unknown().optional(),
});

const eventsSchema = z.object({
  register: z.string().max(200).regex(PATH_RE),
  types: z.array(z.string().max(60)).max(30).optional(),
});

/** { register, types } or null — the register path must be a plain relative path. */
export function parseEvents(raw) {
  const r = eventsSchema.safeParse(raw);
  if (!r.success) return null;
  if (/[{}]/.test(r.data.register) || r.data.register.split("/").some((x) => x === "." || x === "..")) return null;
  return { register: r.data.register, types: (r.data.types || []).filter((t) => /^[a-z][a-z0-9_.]{0,59}$/.test(t)) };
}

const intosAgentsSchema = z.object({ push: z.string().max(200).regex(PATH_RE) });

/** { push } or null — like `events.register`, a plain relative path (§2c). */
export function parseIntosAgents(raw) {
  const r = intosAgentsSchema.safeParse(raw);
  if (!r.success) return null;
  if (/[{}]/.test(r.data.push) || r.data.push.split("/").some((x) => x === "." || x === "..")) return null;
  return { push: r.data.push };
}

/** { push } or null — where IntelligenceOS sends the email block list (Email Log contract v1). */
export function parseEmailBlocklist(raw) {
  return parseIntosAgents(raw);
}

/** { event } or null — the event the portal sends for each email it sends. */
export function parseEmailLog(raw) {
  if (!raw || typeof raw !== "object") return null;
  const event = typeof raw.event === "string" && /^[a-z][a-z0-9_.]{0,59}$/.test(raw.event) ? raw.event : "email.sent";
  return { event };
}

const EMAIL_RE = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[^\s@<>"]{2,}$/;
const person = (v) => {
  if (!v || typeof v !== "object") return null;
  const email = typeof v.email === "string" ? v.email.trim().slice(0, 254) : "";
  const name = typeof v.name === "string" ? v.name.replace(/[\r\n\t]+/g, " ").trim().slice(0, 120) : "";
  const ok = EMAIL_RE.test(email);
  if (!ok && !name) return null;
  return { name: name || email, email: ok ? email.toLowerCase() : null };
};

/**
 * The portal agent's named owner (approver) and backup from `manifest.agent`
 * (ATLAS Agent Owner Standard §4): { owner, backup } with each { name, email }
 * or null. Returns null when the portal does not publish one (older portals).
 */
export function parseAgentOwner(raw) {
  if (!raw || typeof raw !== "object") return null;
  const owner = person(raw.owner);
  const backup = person(raw.backup);
  if (!owner && !backup) return null;
  return { owner, backup };
}

export class ManifestError extends Error {}

/**
 * Returns { project, key, actions, skipped: [{ id, reason }] }.
 * Throws ManifestError when the document as a whole is unusable.
 */
export function parseManifest(doc) {
  const top = manifestSchema.safeParse(doc);
  if (!top.success) {
    const i = top.error.issues[0];
    const where = i.path.join(".") || "manifest";
    if (i.path[0] === "spec") throw new ManifestError(`This project speaks a different Agent API version (expected "${SPEC_VERSION}").`);
    throw new ManifestError(`The project's manifest is not valid (${where}: ${i.message}).`);
  }
  const { project, key, actions: raw } = top.data;
  const events = parseEvents(top.data.events);
  const intosAgents = parseIntosAgents(top.data.intosAgents);
  const agentOwner = parseAgentOwner(top.data.agent);
  const emailBlocklist = parseEmailBlocklist(top.data.emailBlocklist);
  const emailLog = parseEmailLog(top.data.emailLog);
  const actions = [];
  const skipped = [];
  const seen = new Set();

  for (const item of raw) {
    const parsed = actionSchema.safeParse(item);
    const id = typeof item?.id === "string" ? item.id.slice(0, 60) : "?";
    if (!parsed.success) {
      skipped.push({ id, reason: `invalid (${parsed.error.issues[0].path.join(".")}: ${parsed.error.issues[0].message})` });
      continue;
    }
    const a = parsed.data;
    if (seen.has(a.id)) {
      skipped.push({ id: a.id, reason: "duplicate id" });
      continue;
    }
    if (a.risk === "destructive") {
      skipped.push({ id: a.id, reason: "deleting actions are never allowed for agents" });
      continue;
    }
    if (a.path.split("/").some((s) => s === "." || s === "..") || /[{}]/.test(a.path.replace(PLACEHOLDER_RE, ""))) {
      skipped.push({ id: a.id, reason: "invalid path" });
      continue;
    }
    if (a.method === "GET" && a.params.some((p) => p.in === "body")) {
      skipped.push({ id: a.id, reason: "a GET action cannot have body parameters" });
      continue;
    }
    // Path placeholders must be required path params; add any the manifest forgot.
    const names = new Set(a.params.map((p) => p.name));
    if (names.size !== a.params.length) {
      skipped.push({ id: a.id, reason: "a parameter name is used twice" });
      continue;
    }
    for (const ph of placeholders(a.path)) {
      const p = a.params.find((x) => x.name === ph);
      if (!p) a.params.push({ name: ph, in: "path", type: "string", required: true, description: "" });
      else Object.assign(p, { in: "path", required: true });
    }
    if (a.params.some((p) => p.in === "path" && !placeholders(a.path).includes(p.name))) {
      skipped.push({ id: a.id, reason: "a path parameter is missing from the path" });
      continue;
    }
    seen.add(a.id);
    actions.push({ ...a, risk: a.method === "POST" ? "write" : a.risk });
  }
  return { project, key, actions, skipped, ...(events ? { events } : {}), ...(intosAgents ? { intosAgents } : {}), ...(agentOwner ? { agentOwner } : {}), ...(emailBlocklist ? { emailBlocklist } : {}), ...(emailLog ? { emailLog } : {}) };
}

/**
 * Checks and converts the agent's params for one action. Pure.
 * Returns { path: {..}, query: {..}, body: {..} } or throws Error with a plain message.
 */
/**
 * A date param documented as YYYY-MM-DD: keep the date of an ISO timestamp
 * ("2026-12-12T10:00:00Z" → "2026-12-12") and lower-case today / yesterday.
 * Anything else is passed through for the portal to judge. Pure.
 */
export function normaliseDate(v) {
  const t = String(v).trim();
  const iso = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}/.exec(t);
  if (iso) return iso[1];
  if (/^(today|yesterday)$/i.test(t)) return t.toLowerCase();
  return t;
}

// Names models often use for a documented parameter ("from" for from_date, "q" for text, ...).
const PARAM_SYNONYMS = {
  from: ["from_date", "date_from", "start_date", "since"],
  start: ["from_date", "date_from", "start_date", "since"],
  to: ["to_date", "date_to", "end_date", "until"],
  end: ["to_date", "date_to", "end_date", "until"],
  q: ["text", "query", "search", "q"],
  query: ["text", "q", "search"],
  search: ["text", "q", "query"],
  keyword: ["text", "q", "query", "search"],
  max: ["limit"],
  count: ["limit"],
  top: ["limit"],
  page_size: ["limit"],
  per_page: ["limit"],
  order: ["sort"],
  order_by: ["sort"],
  sort_by: ["sort"],
  sort_order: ["sort"],
};

/**
 * The documented parameter an unknown name stands for, or null: a known synonym
 * ("from" → "from_date"), else the one parameter named "<k>_…" / "…_<k>". Pure.
 */
export function resolveParamName(k, names) {
  const key = String(k).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (names.includes(key)) return key;
  const syn = (PARAM_SYNONYMS[key] || []).find((n) => names.includes(n));
  if (syn) return syn;
  const near = names.filter((n) => n.startsWith(`${key}_`) || n.endsWith(`_${key}`));
  return near.length === 1 ? near[0] : null;
}

// Values models often send for a sort / order enum.
const ENUM_SYNONYMS = {
  newest: ["desc", "latest", "recent", "new", "newest_first", "created_desc", "date_desc", "created_at_desc", "most_recent"],
  latest: ["desc", "newest", "recent", "created_desc", "date_desc", "created_at_desc", "most_recent"],
  oldest: ["asc", "earliest", "old", "oldest_first", "created_asc", "date_asc", "created_at_asc"],
  earliest: ["asc", "oldest", "created_asc", "date_asc", "created_at_asc"],
  amount_high: ["amount_desc", "highest", "highest_amount", "value_desc", "total_desc", "price_desc"],
  amount_low: ["amount_asc", "lowest", "lowest_amount", "value_asc", "total_asc", "price_asc"],
};

/** The allowed enum value a model's variant means ("Down" → "down", "created_desc" → "newest"), or undefined. Pure. */
export function resolveEnumValue(v, allowed) {
  const raw = String(v).trim();
  const exact = allowed.find((e) => e.toLowerCase() === raw.toLowerCase());
  if (exact !== undefined) return exact;
  const key = raw.toLowerCase().replace(/[\s-]+/g, "_");
  const flat = allowed.find((e) => e.toLowerCase().replace(/[\s-]+/g, "_") === key);
  if (flat !== undefined) return flat;
  const syn = allowed.filter((e) => (ENUM_SYNONYMS[e.toLowerCase()] || []).includes(key));
  return syn.length === 1 ? syn[0] : undefined;
}

/** The documented maximum of a number parameter ("… (default 10, max 50)"), or null. Pure. */
export function documentedMax(description) {
  const m = /\b(?:max(?:imum)?|at most|up to|<=)\s*:?\s*(\d+)\b/i.exec(String(description || ""));
  return m ? Number(m[1]) : null;
}

// Names models use for a relative date range ("period": "this_month") on an action that takes from / to dates.
const PERIOD_KEYS = new Set(["period", "date_range", "daterange", "range", "timeframe", "time_frame", "time_period", "time_range", "duration", "window", "when"]);

/** YYYY-MM-DD of `date` on the wall clock of `timeZone` (Asia/Kolkata when invalid). Pure. */
function ymdIn(date, timeZone) {
  const fmt = (tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  try {
    return fmt(timeZone || "Asia/Kolkata");
  } catch {
    return fmt("Asia/Kolkata");
  }
}

/**
 * A relative period ("this_month", "today", "last 7 days", "2026-12") as
 * { from, to } YYYY-MM-DD dates on the person's clock, or null when not
 * understood. Weeks start on Monday; "this …" ends today. Pure.
 */
export function periodRange(value, { timeZone = "Asia/Kolkata", now = new Date() } = {}) {
  const key = String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const [y, m, d] = ymdIn(now instanceof Date ? now : new Date(now), timeZone).split("-").map(Number);
  const day = (yy, mm, dd) => new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  const today = day(y, m, d);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
  const month = /^(\d{4})_(\d{2})$/.exec(key);
  if (month) return { from: day(+month[1], +month[2], 1), to: day(+month[1], +month[2] + 1, 0) };
  const lastN = /^(?:last|past|previous)_(\d{1,3})_days?$/.exec(key);
  if (lastN) return { from: day(y, m, d - Number(lastN[1]) + 1), to: today };
  switch (key) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: day(y, m, d - 1), to: day(y, m, d - 1) };
    case "this_week":
    case "current_week":
    case "week":
    case "wtd":
      return { from: day(y, m, d - dow), to: today };
    case "last_week":
    case "previous_week":
      return { from: day(y, m, d - dow - 7), to: day(y, m, d - dow - 1) };
    case "this_month":
    case "current_month":
    case "month":
    case "mtd":
    case "month_to_date":
      return { from: day(y, m, 1), to: today };
    case "last_month":
    case "previous_month":
      return { from: day(y, m - 1, 1), to: day(y, m, 0) };
    case "this_year":
    case "current_year":
    case "year":
    case "ytd":
    case "year_to_date":
      return { from: day(y, 1, 1), to: today };
    case "last_year":
    case "previous_year":
      return { from: day(y - 1, 1, 1), to: day(y - 1, 12, 31) };
    default:
      return null;
  }
}

/**
 * `opts.timeZone` / `opts.now`: the acting person's clock, used to turn a
 * relative "period" into from / to dates.
 */
export function checkParams(action, params, opts = {}) {
  if (params == null) params = {};
  if (typeof params !== "object" || Array.isArray(params)) throw new Error("params must be an object.");
  const out = { path: {}, query: {}, body: {} };
  const byName = new Map(action.params.map((p) => [p.name, p]));
  const names = action.params.map((p) => p.name);
  // A relative period on an action with from / to dates becomes those dates, unless they are given.
  const fromName = resolveParamName("from", names);
  const toName = resolveParamName("to", names);
  const periodKey = Object.keys(params).find((k) => !byName.has(k) && PERIOD_KEYS.has(k.toLowerCase()));
  if (periodKey && fromName && toName && fromName !== toName) {
    const r = periodRange(params[periodKey], opts);
    if (!r) {
      throw new Error(`"${periodKey}": "${params[periodKey]}" is not a period I know. Send ${fromName} and ${toName} (YYYY-MM-DD) instead, or a period like today, this_week, this_month, last_month, last_7_days.`);
    }
    params = { ...params };
    delete params[periodKey];
    if (params[fromName] == null || params[fromName] === "") params[fromName] = r.from;
    if (params[toName] == null || params[toName] === "") params[toName] = r.to;
  }
  // A near-miss name ("from" for from_date) is moved to the documented one, unless that is also given.
  const given = {};
  for (const [k, v] of Object.entries(params)) {
    const name = byName.has(k) ? k : resolveParamName(k, names);
    if (name && name !== k && (Object.hasOwn(params, name) || Object.hasOwn(given, name))) continue;
    given[name || k] = v;
  }
  params = given;
  for (const k of Object.keys(params)) {
    if (!byName.has(k)) {
      throw new Error(`Unknown parameter "${k}" for ${action.id}. Allowed: ${action.params.map((p) => p.name).join(", ") || "none"}.`);
    }
  }
  for (const p of action.params) {
    let v = params[p.name];
    if (v == null || v === "") {
      if (p.required) throw new Error(`Missing required parameter "${p.name}".`);
      continue;
    }
    if (p.type === "number" || p.type === "integer") {
      const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
      if (typeof n !== "number" || !Number.isFinite(n) || (p.type === "integer" && !Number.isInteger(n))) {
        throw new Error(`"${p.name}" must be ${p.type === "integer" ? "a whole number" : "a number"}.`);
      }
      v = n;
      // Over the documented cap ("max 50"): use the cap rather than fail the call.
      const max = documentedMax(p.description);
      if (max != null && v > max) v = max;
    } else if (p.type === "boolean") {
      if (v === "true" || v === "false") v = v === "true";
      if (typeof v !== "boolean") throw new Error(`"${p.name}" must be true or false.`);
    } else {
      if (!["string", "number"].includes(typeof v)) throw new Error(`"${p.name}" must be text.`);
      v = String(v);
      if (v.length > 2000) throw new Error(`"${p.name}" is too long.`);
      if (p.in === "path" && (v === "." || v === "..")) throw new Error(`Invalid value for "${p.name}".`);
    }
    if (typeof v === "string" && /YYYY-MM-DD/.test(p.description || "")) v = normaliseDate(v);
    if (p.enum && !p.enum.includes(String(v))) {
      // Models often send "Down", " down " or "desc": accept a case / space variant or a common synonym.
      const hit = resolveEnumValue(v, p.enum);
      if (hit === undefined) throw new Error(`"${p.name}" must be one of: ${p.enum.join(", ")}.`);
      v = hit;
    }
    out[p.in][p.name] = v;
  }
  return out;
}
