import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { getDataDir } from "../config/env.js";
import { StorageError } from "../storage/jsonFile.js";

/**
 * Email Log (ATLAS Email Log & Block List contract v1, part 4).
 *
 * Every ATLAS portal reports each email it sends with a signed `email.sent`
 * event (see projectEvents.js). The rows are kept here, one JSON-lines file per
 * IST day (`email-log-YYYY-MM-DD.jsonl` in DATA_DIR), so:
 *   - retention is a file delete (RETENTION_DAYS, pruned at most once an hour),
 *   - a query reads only the days of its date range,
 *   - one day can never grow without bound (MAX_DAY_BYTES; the rest is dropped
 *     with a warning — the portal never waits on us).
 * No email bodies or attachments are ever stored (the portals do not send them).
 */

export const RETENTION_DAYS = 90;
export const MAX_DAY_BYTES = 50 * 1024 * 1024;
export const MAX_EMAILS_PER_EVENT = 200;
export const MAX_PAGE = 500;
export const MAX_EXPORT = 20_000;
const MAX_ADDRS = 100;
const KINDS = ["agent", "system", "external"];
const STATUSES = ["sent", "failed", "blocked"];
const FILE_RE = /^email-log-(\d{4}-\d{2}-\d{2})\.jsonl$/;
const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

const str = (v, n) => (v == null ? "" : String(v)).replace(/[\r\n\t]+/g, " ").trim().slice(0, n);

/** The IST calendar day (YYYY-MM-DD) of an instant. Pure. */
export function istDay(ms) {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

const dayMs = (ymd) => Date.parse(`${ymd}T00:00:00Z`) - IST_OFFSET_MS;
const addDays = (ymd, n) => istDay(dayMs(ymd) + n * DAY_MS);
const fileFor = (ymd) => `email-log-${ymd}.jsonl`;
const dir = () => path.resolve(getDataDir());

const ADDR_RE = /^[^\s@<>"(),;:]{1,64}@[^\s@<>"(),;:]{1,190}\.[^\s@<>"(),;:]{2,}$/;

/** "Name <A@B.c>" or "a@b.c" → "a@b.c" (lower-case), or "" when it is not an address. Pure. */
export function bareAddress(v) {
  if (typeof v !== "string") return "";
  const m = /<([^<>]+)>/.exec(v);
  const a = (m ? m[1] : v).trim().toLowerCase().slice(0, 254);
  return ADDR_RE.test(a) ? a : "";
}

function addrList(v) {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;]/) : [];
  const out = [];
  for (const x of list) {
    const a = bareAddress(x);
    if (a && !out.includes(a)) out.push(a);
    if (out.length >= MAX_ADDRS) break;
  }
  return out;
}

/** One reported email, slimmed to what the log shows. Returns null for junk. Pure. */
export function slimEmail(e, { projectId, portal, receivedAt }) {
  if (!e || typeof e !== "object") return null;
  const id = str(e.id, 120);
  const atMs = Date.parse(e.at || "");
  const at = Number.isFinite(atMs) ? new Date(atMs).toISOString() : receivedAt;
  const row = {
    key: `${projectId}:${id || at}`,
    projectId: str(projectId, 80),
    portal: str(portal, 100),
    id,
    at,
    subject: str(e.subject, 300),
    from: bareAddress(e.from) || str(e.from, 254),
    to: addrList(e.to),
    cc: addrList(e.cc),
    bcc: addrList(e.bcc),
    blocked: addrList(e.blocked),
    kind: KINDS.includes(e.kind) ? e.kind : "system",
    agent: str(e.agent, 80) || null,
    status: STATUSES.includes(e.status) ? e.status : "sent",
    error: str(e.error, 300) || null,
    receivedAt,
  };
  if (!row.id && !row.subject && !row.to.length && !row.blocked.length) return null;
  return row;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

let lastPrune = 0;

/** Deletes day files older than the retention window. Never throws. */
export async function pruneOld({ nowMs = Date.now(), force = false } = {}) {
  if (!force && nowMs - lastPrune < 3_600_000) return 0;
  lastPrune = nowMs;
  const oldest = addDays(istDay(nowMs), -(RETENTION_DAYS - 1));
  let removed = 0;
  try {
    for (const name of await fs.readdir(dir())) {
      const m = FILE_RE.exec(name);
      if (m && m[1] < oldest) {
        await fs.unlink(path.join(dir(), name)).catch(() => {});
        removed += 1;
      }
    }
  } catch {
    /* no data dir yet */
  }
  return removed;
}

/**
 * Stores the emails of one `email.sent` event. Returns { stored, dropped }.
 * Throws StorageError when the disk is not writable (the event is then not
 * marked as received, so the portal's retry is not lost).
 */
export async function appendEmails(projectId, portal, emails, { nowMs = Date.now() } = {}) {
  const receivedAt = new Date(nowMs).toISOString();
  const list = Array.isArray(emails) ? emails.slice(0, MAX_EMAILS_PER_EVENT) : [];
  const byDay = new Map();
  for (const e of list) {
    const row = slimEmail(e, { projectId, portal, receivedAt });
    if (!row) continue;
    const day = istDay(Date.parse(row.at));
    // A row dated outside the retention window (or far in the future) is filed under today.
    const today = istDay(nowMs);
    const d = day > today || day < addDays(today, -(RETENTION_DAYS - 1)) ? today : day;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(row);
  }
  let stored = 0;
  let dropped = Math.max(0, (Array.isArray(emails) ? emails.length : 0) - list.length);
  if (!byDay.size) return { stored, dropped };
  try {
    await fs.mkdir(dir(), { recursive: true });
    for (const [day, rows] of byDay) {
      const file = path.join(dir(), fileFor(day));
      const size = await fs.stat(file).then((s) => s.size, () => 0);
      if (size >= MAX_DAY_BYTES) {
        dropped += rows.length;
        continue;
      }
      await fs.appendFile(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
      stored += rows.length;
    }
  } catch (err) {
    throw new StorageError(err);
  }
  if (dropped) console.warn(`[email-log] ${dropped} email row(s) from ${portal || projectId} not stored (day cap or event cap).`);
  pruneOld({ nowMs }).catch(() => {});
  return { stored, dropped };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Normalised filters with a bounded date range (default: the last 7 days). Pure. */
export function normaliseFilters(f = {}, { nowMs = Date.now() } = {}) {
  const today = istDay(nowMs);
  const oldest = addDays(today, -(RETENTION_DAYS - 1));
  let to = YMD_RE.test(f.to || "") ? f.to : today;
  let from = YMD_RE.test(f.from || "") ? f.from : addDays(to, -6);
  if (to > today) to = today;
  if (from < oldest) from = oldest;
  if (from > to) [from, to] = [to, from];
  return {
    from,
    to,
    portal: str(f.portal, 80),
    kind: KINDS.includes(f.kind) ? f.kind : "",
    status: STATUSES.includes(f.status) ? f.status : "",
    q: str(f.q, 200).toLowerCase(),
  };
}

/** Filters from a request URL's query string. Pure. */
export function filtersFromUrl(url) {
  const sp = new URL(url).searchParams;
  return { portal: sp.get("portal") || "", kind: sp.get("kind") || "", status: sp.get("status") || "", from: sp.get("from") || "", to: sp.get("to") || "", q: sp.get("q") || "" };
}

/** Does a row match the filters (portal / kind / status / recipient-or-subject search)? Pure. */
export function matches(row, f) {
  if (f.portal && row.projectId !== f.portal) return false;
  if (f.kind && row.kind !== f.kind) return false;
  if (f.status && row.status !== f.status) return false;
  if (f.q) {
    const hay = [row.subject, row.from, row.agent || "", ...row.to, ...row.cc, ...row.bcc, ...row.blocked].join(" ").toLowerCase();
    if (!hay.includes(f.q)) return false;
  }
  return true;
}

async function readDay(day) {
  let raw;
  try {
    raw = await fs.readFile(path.join(dir(), fileFor(day)), "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of raw.split("\n")) {
    if (!line) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* a partly written line */
    }
  }
  return out;
}

/**
 * Rows matching the filters, newest first: { rows, total, from, to }.
 * `limit` ≤ MAX_PAGE; `all: true` (CSV export) returns up to MAX_EXPORT.
 */
export async function queryEmails(filters = {}, { limit = 100, offset = 0, all = false, nowMs = Date.now() } = {}) {
  const f = normaliseFilters(filters, { nowMs });
  await pruneOld({ nowMs }).catch(() => {});
  const seen = new Set();
  const hits = [];
  for (let day = f.to; day >= f.from; day = addDays(day, -1)) {
    for (const row of await readDay(day)) {
      if (!row || typeof row !== "object" || seen.has(row.key)) continue;
      seen.add(row.key);
      if (matches(row, f)) hits.push(row);
    }
  }
  hits.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const cap = all ? MAX_EXPORT : Math.min(Math.max(1, Number(limit) || 100), MAX_PAGE);
  const start = all ? 0 : Math.max(0, Number(offset) || 0);
  return { rows: hits.slice(start, start + cap), total: hits.length, from: f.from, to: f.to, filters: f };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

const IST_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/** "20-12-2026 14:05:09" in IST. Pure. */
export function istTime(iso) {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "";
  const p = Object.fromEntries(IST_FMT.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.day}-${p.month}-${p.year} ${p.hour === "24" ? "00" : p.hour}:${p.minute}:${p.second}`;
}

const cell = (v) => {
  let s = String(v ?? "");
  // Never let a spreadsheet run a cell as a formula.
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_COLUMNS = ["Time (IST)", "Portal", "Agent", "Kind", "Status", "Subject", "From", "To", "Cc", "Bcc", "Blocked", "Error"];

/** CSV text (BOM + CRLF) for a list of rows. Pure. */
export function toCsv(rows) {
  const lines = [CSV_COLUMNS.join(",")];
  for (const r of rows) {
    lines.push(
      [istTime(r.at), r.portal, r.agent || "", r.kind, r.status, r.subject, r.from, r.to.join("; "), r.cc.join("; "), r.bcc.join("; "), r.blocked.join("; "), r.error || ""]
        .map(cell)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
