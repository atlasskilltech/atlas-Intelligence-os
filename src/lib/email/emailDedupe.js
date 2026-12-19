import "server-only";
import { createHash } from "node:crypto";
import { readJson, writeJson } from "../storage/jsonFile.js";

/**
 * Agent-email noise guards (watchers run every hour):
 *   - nothingToReport(): a short "all healthy / nothing needs you" message with
 *     no report is not worth an email — it is skipped.
 *   - an IDENTICAL email (same subject + body + report) from the same agent
 *     within 24 h of the last one sent is skipped (live runs only; a test run
 *     always sends so "Run test" shows what arrives).
 * Stored in DATA_DIR/email-sent-log.json: { [agentId]: [{ h, at }] }.
 */

const FILE = "email-sent-log.json";
export const DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000;

const NOTHING_RE =
  /^\s*(?:all\s+(?:agents|portals|systems)\s+(?:are\s+)?healthy|nothing\s+(?:needs\s+you|needs\s+(?:your\s+)?attention|to\s+report|new|found)|no\s+(?:issues|problems|alerts|changes)(?:\s+found)?|everything\s+(?:is\s+)?(?:fine|ok|okay|healthy))\b/i;

/** True when an email would say only that nothing needs attention. */
export function nothingToReport(message, report) {
  if (report) return false;
  const m = String(message || "").trim();
  return m.length > 0 && m.length <= 240 && NOTHING_RE.test(m);
}

export function mailHash(mail) {
  return createHash("sha256").update(`${mail.subject}\n${mail.text}`).digest("hex").slice(0, 32);
}

/** True when this agent already sent this exact email within the window. */
export async function sentRecently(agentId, hash, now = Date.now()) {
  if (!agentId) return false;
  const log = await readJson(FILE, {});
  return (log[agentId] || []).some((e) => e.h === hash && now - e.at < DEDUPE_WINDOW_MS);
}

/** Records a sent email (keeps only the window). */
export async function recordSent(agentId, hash, now = Date.now()) {
  if (!agentId) return;
  const log = await readJson(FILE, {});
  for (const id of Object.keys(log)) {
    log[id] = (log[id] || []).filter((e) => now - e.at < DEDUPE_WINDOW_MS);
    if (!log[id].length) delete log[id];
  }
  log[agentId] = [...(log[agentId] || []), { h: hash, at: now }].slice(-50);
  await writeJson(FILE, log);
}
