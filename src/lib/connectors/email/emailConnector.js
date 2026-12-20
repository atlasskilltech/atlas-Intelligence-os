import "server-only";
import nodemailer from "nodemailer";
import { getAppUrl, getEmailConfig } from "../../config/env.js";
import { getSenderFor } from "../../email/senderSettings.js";
import { mailHash, nothingToReport, recordSent, sentRecently } from "../../email/emailDedupe.js";
import { defineConnector } from "../defineConnector.js";
import { safeFetch } from "../http/safeFetch.js";
import { baseUrlOf, buildBrandedEmail, renderReport } from "../../email/emailShell.js";
import { SUPER_AGENT } from "../../portals/portalAgents.js";

/**
 * Email connector (SMTP or SendGrid API). One action: email the agent's OWNER.
 * The recipient is never taken from the model's arguments — it is always
 * ctx.run.ownerEmail — so an agent cannot email anyone else.
 *
 * The "From" is the owner's own sender (Email sender page), else the default
 * (SENDGRID_FROM_EMAIL, else tech@atlasuniversity.edu.in).
 *
 * Env: SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS, or SENDGRID_API_KEY — see getEmailConfig().
 */

const SENDGRID_URL = "https://api.sendgrid.com/v3/mail/send";
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

// Subject lines must be one line (no header injection).
const oneLine = (s, n) => String(s ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, n);

export { renderReport };

/**
 * An agent's email in the branded shell (src/lib/email/emailShell.js — the ONE
 * shell every IntelligenceOS email uses). The message is markdown.
 * Extra (optional): title, facts, cta, from, reason — passed to the shell;
 * runId adds an "Open the run" button when the app URL is known.
 */
export function buildEmail({ subject, message, report, agentName, appUrl = getAppUrl(), runId, title, facts, cta, from, reason }) {
  const name = oneLine(agentName, 100) || "Agent";
  const finalSubject = oneLine(subject, 200) || `Update from ${oneLine(agentName, 100) || "your agent"}`;
  const base = baseUrlOf(appUrl);
  const runCta = !cta && runId && base && /^[a-z0-9_-]+$/i.test(String(runId)) ? { label: "Open the run", url: `${base}/runs/${runId}` } : cta;
  return buildBrandedEmail({
    subject: finalSubject,
    title,
    message,
    facts,
    report,
    cta: runCta,
    agentLabel: name,
    appUrl: base,
    from: from || `This is an automatic email from ${SUPER_AGENT.name}, the ATLAS IntelligenceOS agent, for your agent "${name}".`,
    reason: reason || `You get it because you own the agent "${name}" in ATLAS IntelligenceOS.`,
  });
}

/** Sends one email with the configured provider. `from` = { email, name }. Throws a readable error. */
export async function sendMail({ cfg, to, from, mail }) {
  if (cfg.provider === "smtp") return sendSmtp({ smtp: cfg.smtp, to, from, mail });
  return sendSendGrid({ apiKey: cfg.apiKey, to, from, mail });
}

async function sendSmtp({ smtp, to, from, mail }) {
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass || "" } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    await transport.sendMail({
      from: { address: from.email, name: oneLine(from.name, 100) },
      to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
  } catch (err) {
    const code = err?.responseCode || err?.code || "";
    const raw = String(err?.response || err?.message || "unknown error").replace(/\s+/g, " ").slice(0, 300);
    const hint =
      err?.code === "EAUTH"
        ? " Check SMTP_USER and SMTP_PASS."
        : /sender|from address|verified|not owned|relay/i.test(raw)
          ? ` The sender ${from.email} must be allowed (verified) on the mail server.`
          : ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"].includes(err?.code)
            ? ` Could not reach ${smtp.host}:${smtp.port}. Check SMTP_HOST, SMTP_PORT and SMTP_SECURE.`
            : "";
    throw new Error(`The mail server refused the email${code ? ` (${code})` : ""}: ${raw}.${hint}`);
  } finally {
    transport.close();
  }
}

async function sendSendGrid({ apiKey, to, from, mail }) {
  const res = await safeFetch(SENDGRID_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    sensitiveHeaders: ["authorization"],
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }],
      from: { email: from.email, name: oneLine(from.name, 100) },
      subject: mail.subject,
      content: [
        { type: "text/plain", value: mail.text },
        { type: "text/html", value: mail.html },
      ],
    }),
    timeoutMs: 20_000,
    maxRedirects: 0,
  });
  if (res.status < 200 || res.status >= 300) {
    let detail = "";
    try {
      detail = (JSON.parse(res.body)?.errors || []).map((e) => e.message).filter(Boolean).join("; ");
    } catch {
      /* not JSON */
    }
    const hint = /from address|sender identity|verified/i.test(detail) ? ` The sender ${from.email} must be verified in SendGrid.` : "";
    throw new Error(`SendGrid refused the email (HTTP ${res.status})${detail ? `: ${detail.slice(0, 300)}` : ""}.${hint}`);
  }
}

const emailOwner = {
  parameters: {
    type: "object",
    additionalProperties: false,
    required: ["subject", "message"],
    properties: {
      subject: { type: "string", maxLength: 200, description: "Email subject line." },
      message: { type: "string", maxLength: 8000, description: "Email body: a short, clear summary for the owner. Simple markdown is fine (bold, bullet lists, tables). Do not email when nothing needs attention." },
      includeReport: { type: "boolean", description: "Add the latest report created in this run (report.create_report) below the message. Default true." },
    },
  },
  async isReady(ctx = {}) {
    return Boolean(getEmailConfig() && (ctx.ownerEmail === undefined || ctx.ownerEmail || ctx.mailTo?.length));
  },
  async describe(ctx = {}) {
    if (ctx.mailTo?.length) return `This is a system agent: the email goes to ${ctx.mailTo.join(", ")}; you cannot choose the recipient.`;
    return ctx.ownerEmail ? `The email always goes to the agent's owner (${ctx.ownerEmail}); you cannot choose the recipient.` : "";
  },
  async execute(args, ctx) {
    const cfg = getEmailConfig();
    if (!cfg) throw new Error("Email is not set up on the server (add SMTP_HOST/SMTP_USER/SMTP_PASS or SENDGRID_API_KEY).");
    // A SEEDED agent (owner picked by role) mails its named approver/backup, else the Tech
    // mailbox (run.mailTo); an agent a person created mails its owner.
    const list = (Array.isArray(ctx.run?.mailTo) && ctx.run.mailTo.length ? ctx.run.mailTo : [ctx.run?.ownerEmail]).filter((e) => e && EMAIL_RE.test(e));
    if (!list.length) throw new Error("The agent's owner has no email address on file, so the email was not sent.");
    const to = list.join(", ");

    const reports = ctx.getReports?.() || [];
    const report = args.includeReport === false ? null : reports.at(-1) || null;
    // A watcher that found nothing must not email ("nothing needs you" is noise).
    if (nothingToReport(args.message, report)) return { sent: false, skipped: "nothing to report", to };
    const mail = buildEmail({ subject: args.subject, message: args.message, report, agentName: ctx.run?.agentName, runId: ctx.run?.id });
    const live = ctx.run?.mode !== "test";
    // Owner-only email runs for real in test runs too (so "Run test" shows what arrives); mark it.
    if (!live) mail.subject = `[Test run] ${mail.subject}`.slice(0, 200);
    // The same alert again within 24 h is not re-sent (hourly watchers).
    const hash = mailHash(mail);
    if (live && (await sentRecently(ctx.run?.agentId, hash))) return { sent: false, skipped: "same email already sent in the last 24 hours", to };

    const from = await getSenderFor(ctx.run?.ownerId);
    for (const one of list) await sendMail({ cfg, to: one, from, mail }); // each recipient gets their own copy
    if (live) await recordSent(ctx.run?.agentId, hash).catch(() => {});
    return { sent: true, to, from: from.email, subject: mail.subject, includedReport: Boolean(report) };
  },
};

export const emailConnector = defineConnector({
  id: "email",
  actions: { email_owner: emailOwner },
  status: async () => {
    const cfg = getEmailConfig();
    if (!cfg) return { ready: false, message: "Set SMTP_HOST, SMTP_USER and SMTP_PASS (or SENDGRID_API_KEY) on the server" };
    const via = cfg.provider === "smtp" ? `SMTP ${cfg.smtp.host}:${cfg.smtp.port}` : "SendGrid API";
    return { ready: true, message: `Ready · ${via} · default sender ${cfg.from} (each user can set their own on the Email sender page)` };
  },
});
