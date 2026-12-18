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
  const link = url ? `${url}/runs/${run.id}` : `/runs/${run.id}`;
  const mail = buildEmail({
    subject: `Approval needed: ${run.agentName}`,
    message:
      `Hello ${who.name || ""},\n\n` +
      `The agent "${run.agentName}" is waiting for approval to ${toolName}. You are its ${role === "backup" ? "backup approver" : "approver"}, so only you${role === "backup" ? ", the approver" : ", the backup approver"} or an administrator can decide it.\n\n` +
      `Review and approve or reject it here: ${link}`,
    agentName: run.agentName,
  });
  await sendMail({ cfg, to, from: defaultSender(), mail });
  return { sent: true, to };
}
