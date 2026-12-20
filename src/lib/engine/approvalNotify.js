import "server-only";
import { getAppUrl, getEmailConfig } from "../config/env.js";
import { buildEmail, sendMail } from "../connectors/email/emailConnector.js";
import { defaultSender } from "../email/senderSettings.js";
import { personForActorId } from "../users/userRepo.js";

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/**
 * Emails one named approver that a run is waiting for them. Uses the server's
 * default sender (the approver is not the agent owner, so the owner's own
 * sender is not assumed). Skips quietly when email is not set up or the person
 * has no address. Throws on a send failure — the caller runs it detached.
 */
export async function emailApprover({ approverId, person = null, run, toolName = "continue", role = "approver" }) {
  const cfg = getEmailConfig();
  if (!cfg) return { sent: false, reason: "email not set up" };
  const who = person?.email ? person : await personForActorId(approverId);
  const to = who?.email;
  if (!to || !EMAIL_RE.test(to)) return { sent: false, reason: "no email address" };
  const url = getAppUrl();
  const roleName = role === "backup" ? "backup approver" : role === "tech" ? "Tech mailbox" : "approver";
  const mail = buildEmail({
    subject: `Approval needed: ${run.agentName}`,
    title: `Approval needed: ${run.agentName}`,
    message:
      `Hello ${who.name || ""},\n\n` +
      (role === "tech"
        ? `The system agent **${run.agentName}** is waiting for approval to ${toolName}. No approver or backup has been named on it, so this comes to the Tech mailbox; an administrator can decide it, or name an approver on the agent.`
        : `The agent **${run.agentName}** is waiting for approval to ${toolName}. You are its ${roleName}, so only you${role === "backup" ? ", the approver" : ", the backup approver"} or an administrator can decide it.`) +
      (url ? "" : `\n\nOpen IntelligenceOS → Runs → ${run.id} to approve or reject it.`),
    facts: [
      ["Agent", run.agentName],
      ["Waiting to", toolName],
      ["Your role", roleName],
      ["Run", run.id],
    ],
    cta: url ? { label: "Review and decide", url: `${url}/runs/${run.id}` } : null,
    agentName: run.agentName,
    from: `This is an automatic email from NEXUS, the ATLAS IntelligenceOS agent.`,
    reason: role === "tech" ? `You get it because no approver or backup is named on the system agent "${run.agentName}".` : `You get it because you are the ${roleName} of the agent "${run.agentName}".`,
  });
  await sendMail({ cfg, to, from: defaultSender(), mail });
  return { sent: true, to };
}
