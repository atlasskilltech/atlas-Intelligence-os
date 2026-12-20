/**
 * Who an AGENT email goes to when the agent was SEEDED by IntelligenceOS
 * (owner rule, Dec 2026): a Super Admin is never copied on an agent email
 * unless a person made them the agent's approver or backup.
 *
 * A seeded standing agent ("Network daily briefing", "Network watcher") is
 * created by the system as the FIRST ADMINISTRATOR — the owner was picked by
 * ROLE, not by a person. So for a seeded agent:
 *   - the approver / backup a person named on the agent get the email,
 *     EXCEPT the administrator the seed itself assigned;
 *   - nobody named → the Tech mailbox only (TECH_COPY_EMAIL, else
 *     tech@atlasuniversity.edu.in) — never the list of administrators.
 * An agent a person created is unchanged: its email goes to its owner, who
 * created it.
 *
 * Pure (no database, no network) so it can be unit tested.
 */

export const TECH_MAILBOX_DEFAULT = "tech@atlasuniversity.edu.in";
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** The portal's Tech mailbox: TECH_COPY_EMAIL / TECH_MAILBOX_EMAIL when valid, else tech@atlasuniversity.edu.in. */
export function getTechMailbox() {
  for (const k of ["TECH_COPY_EMAIL", "TECH_MAILBOX_EMAIL"]) {
    const v = String(process.env[k] || "").trim().toLowerCase();
    if (EMAIL_RE.test(v)) return v;
  }
  return TECH_MAILBOX_DEFAULT;
}

/** The actor the seed assigned as owner (null for an agent a person created). */
export function seedAutoOwnerId(agent) {
  if (!agent?.seedKey) return null;
  return agent.seedOwnerId || agent.ownerId || null;
}

/**
 * Email addresses for a seeded agent's mail, or null for an ordinary agent
 * (its owner gets it, as before). `approvers` = { approver, backup } each
 * { id, email } (the run's resolved approvers), or null.
 */
export function seededAgentMailTo(agent, approvers) {
  if (!agent?.seedKey) return null;
  const auto = seedAutoOwnerId(agent);
  const named = [approvers?.approver, approvers?.backup]
    .filter((p) => p && p.id && p.id !== auto)
    .map((p) => String(p.email || "").trim().toLowerCase())
    .filter((e) => EMAIL_RE.test(e));
  const uniq = [...new Set(named)];
  return uniq.length ? uniq : [getTechMailbox()];
}

/**
 * Which of a seeded run's approvers may be EMAILED about a waiting approval:
 * the named ones minus the seed-assigned administrator. Returns
 * { emailList, techFallback } — techFallback true when nobody named is left.
 * For an ordinary run: { emailList: list, techFallback: false } (unchanged).
 */
export function approvalEmailTargets(run, list) {
  const auto = run?.seed?.autoOwnerId || null;
  if (!run?.seed) return { emailList: list, techFallback: false };
  const emailList = list.filter((a) => a.id && a.id !== auto);
  return { emailList, techFallback: emailList.length === 0 };
}
