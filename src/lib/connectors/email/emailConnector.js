import "server-only";
import nodemailer from "nodemailer";
import { getAppUrl, getEmailConfig } from "../../config/env.js";
import { getSenderFor } from "../../email/senderSettings.js";
import { defineConnector } from "../defineConnector.js";
import { safeFetch } from "../http/safeFetch.js";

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

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const paras = (s, style = "margin:0 0 12px;font-size:14px;line-height:1.6;color:#1f2937") =>
  esc(s)
    .split(/\n{2,}/)
    .map((p) => `<p style="${style}">${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
// Subject lines must be one line (no header injection).
const oneLine = (s, n) => String(s ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, n);

/* ATLAS email theme (green header, school badges). */
const FONT = "Arial,Helvetica,sans-serif";
const GREEN = "#15803d";
const GREEN_DARK = "#0f6b3a";
const SCHOOLS = [
  { label: "ISDI", bg: "#e5267d" },
  { label: "ISME", bg: "#1e9ad6" },
  { label: "uGDX", bg: "#e31e3c" },
  { label: "LAW", bg: "#c9562a" },
];
const H2 = `margin:0 0 10px;font-family:${FONT};font-size:18px;font-weight:bold;color:#111827`;
const H3 = `margin:20px 0 8px;padding-left:10px;border-left:3px solid ${GREEN};font-family:${FONT};font-size:15px;font-weight:bold;color:${GREEN_DARK}`;

const badges = () =>
  SCHOOLS.map(
    (b) =>
      `<td style="padding-left:4px"><span style="display:inline-block;background:${b.bg};color:#ffffff;font-family:${FONT};font-size:10px;font-weight:bold;letter-spacing:.3px;padding:3px 6px;border-radius:3px">${b.label}</span></td>`,
  ).join("");

/** Report → { html, text } for the email body. */
export function renderReport(report) {
  const td = `border-bottom:1px solid #e5e7eb;padding:8px 10px;text-align:left;vertical-align:top;font-family:${FONT};font-size:13px;color:#1f2937`;
  const th = `padding:8px 10px;text-align:left;font-family:${FONT};font-size:12px;font-weight:bold;color:#ffffff;background:${GREEN}`;
  const html = [
    `<div style="margin:24px 0 0;padding-top:20px;border-top:1px solid #e5e7eb"></div>`,
    `<h2 style="${H2}">${esc(report.title)}</h2>`,
    paras(report.summary),
    ...(report.sections || []).map((s) => `<h3 style="${H3}">${esc(s.heading)}</h3>${paras(s.body)}`),
    ...(report.tables || []).map(
      (t) =>
        `${t.title ? `<h3 style="${H3}">${esc(t.title)}</h3>` : ""}` +
        `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:0 0 12px;border:1px solid #e5e7eb"><thead><tr>${t.columns.map((c) => `<th style="${th}">${esc(c)}</th>`).join("")}</tr></thead>` +
        `<tbody>${t.rows.map((r, i) => `<tr style="background:${i % 2 ? "#f9fafb" : "#ffffff"}">${r.map((c) => `<td style="${td}">${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`,
    ),
  ].join("");
  const text = [
    report.title,
    "",
    report.summary,
    ...(report.sections || []).flatMap((s) => ["", s.heading, s.body]),
    ...(report.tables || []).flatMap((t) => ["", t.title || "Table", t.columns.join(" | "), ...t.rows.map((r) => r.join(" | "))]),
  ].join("\n");
  return { html, text };
}

/** Email header logo: the hosted white-text logo when the app's public URL is known (APP_URL), else plain text. */
function headerBrand(appUrl) {
  if (!appUrl || !/^https?:\/\//i.test(appUrl)) return `<td style="font-family:${FONT};font-size:15px;color:#ffffff"><b>ATLAS</b> IntelligenceOS</td>`;
  return `<td><img src="${esc(appUrl)}/brand/logo-on-dark.png" width="200" height="30" alt="ATLAS IntelligenceOS" style="display:block;border:0;outline:none;height:30px;width:200px"></td>`;
}

export function buildEmail({ subject, message, report, agentName, appUrl = getAppUrl() }) {
  const rendered = report ? renderReport(report) : null;
  const footer = `Sent by your IntelligenceOS agent "${agentName || "Agent"}".`;
  const finalSubject = oneLine(subject, 200) || `Update from ${oneLine(agentName, 100) || "your agent"}`;
  const html =
    `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
    `<body style="margin:0;padding:0;background:#f3f4f6">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb">` +
    // Header
    `<tr><td style="background:${GREEN};background-image:linear-gradient(135deg,${GREEN_DARK},#22a55a);padding:20px 24px 22px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>` +
    headerBrand(appUrl) +
    `<td align="right"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${badges()}</tr></table></td>` +
    `</tr></table>` +
    `<div style="margin:14px 0 0"><span style="display:inline-block;background:rgba(255,255,255,.2);color:#ffffff;font-family:${FONT};font-size:10px;font-weight:bold;letter-spacing:.6px;padding:4px 10px;border-radius:999px">INTELLIGENCEOS &middot; ${esc(oneLine(agentName, 60).toUpperCase() || "AGENT")}</span></div>` +
    `<div style="margin:10px 0 0;font-family:${FONT};font-size:22px;font-weight:bold;line-height:1.3;color:#ffffff">${esc(finalSubject)}</div>` +
    `</td></tr>` +
    // Body
    `<tr><td style="padding:24px;font-family:${FONT}">` +
    paras(message) +
    (rendered ? rendered.html : "") +
    `</td></tr>` +
    // Footer
    `<tr><td style="padding:14px 24px;border-top:1px solid #e5e7eb;background:#f9fafb;font-family:${FONT};font-size:11px;line-height:1.5;color:#6b7280">` +
    `${esc(footer)}<br>This is an automated message from ATLAS SkillTech University &middot; ATLAS IntelligenceOS. Please do not reply to this email.` +
    `</td></tr>` +
    `</table></td></tr></table></body></html>`;
  const text = [message, rendered ? `\n${rendered.text}` : "", `\n—\n${footer}`].join("\n");
  return { subject: finalSubject, html, text };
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
      message: { type: "string", maxLength: 8000, description: "Email body in plain text: a short, clear summary for the owner." },
      includeReport: { type: "boolean", description: "Add the latest report created in this run (report.create_report) below the message. Default true." },
    },
  },
  async isReady(ctx = {}) {
    return Boolean(getEmailConfig() && (ctx.ownerEmail === undefined || ctx.ownerEmail));
  },
  async describe(ctx = {}) {
    return ctx.ownerEmail ? `The email always goes to the agent's owner (${ctx.ownerEmail}); you cannot choose the recipient.` : "";
  },
  async execute(args, ctx) {
    const cfg = getEmailConfig();
    if (!cfg) throw new Error("Email is not set up on the server (add SMTP_HOST/SMTP_USER/SMTP_PASS or SENDGRID_API_KEY).");
    const to = ctx.run?.ownerEmail;
    if (!to || !EMAIL_RE.test(to)) throw new Error("The agent's owner has no email address on file, so the email was not sent.");

    const reports = ctx.getReports?.() || [];
    const report = args.includeReport === false ? null : reports.at(-1) || null;
    const mail = buildEmail({ subject: args.subject, message: args.message, report, agentName: ctx.run?.agentName });
    // Owner-only email runs for real in test runs too (so "Run test" shows what arrives); mark it.
    if (ctx.run?.mode === "test") mail.subject = `[Test run] ${mail.subject}`.slice(0, 200);

    const from = await getSenderFor(ctx.run?.ownerId);
    await sendMail({ cfg, to, from, mail });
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
