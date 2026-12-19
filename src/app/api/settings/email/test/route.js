import { getEmailConfig } from "@/lib/config/env";
import { buildEmail, sendMail } from "@/lib/connectors/email/emailConnector";
import { getActor } from "@/lib/context";
import { BadRequest, fail, ok } from "@/lib/http/respond";
import { getSenderFor } from "@/lib/email/senderSettings";

/** Sends a test email from the user's sender to the user's own inbox. */
export async function POST() {
  try {
    const actor = await getActor();
    const cfg = getEmailConfig();
    if (!cfg) throw new BadRequest("Email is not set up on the server (add SMTP_HOST/SMTP_USER/SMTP_PASS or SENDGRID_API_KEY).");
    if (!actor.email) throw new BadRequest("Your account has no email address, so there is nowhere to send the test.");
    const from = await getSenderFor(actor.id);
    const mail = buildEmail({
      subject: "IntelligenceOS test email",
      title: "Your test email arrived",
      message: "This is a test email from ATLAS IntelligenceOS. Your agents' emails will look like this and come from the sender below.",
      facts: [
        ["From name", from.name],
        ["From address", from.email],
        ["Sent to", actor.email],
      ],
      agentName: "Email sender settings",
      from: "This is an automatic email from NEXUS, the ATLAS IntelligenceOS agent.",
      reason: "You get it because you pressed \"Send test email\" on the Email sender page.",
    });
    try {
      await sendMail({ cfg, to: actor.email, from, mail });
    } catch (err) {
      throw new BadRequest(err?.message || "The email could not be sent.");
    }
    return ok({ sent: true, to: actor.email, from: from.email });
  } catch (err) {
    return fail(err);
  }
}
