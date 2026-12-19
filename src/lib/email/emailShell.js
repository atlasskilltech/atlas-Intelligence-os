/**
 * The ONE branded email shell of IntelligenceOS (every email the portal sends
 * goes through it: agent emails, approval requests, the test email).
 *
 * Plain JS, no server-only imports, so it is unit tested directly.
 *
 *   - Header: "ATLAS SkillTech University" wordmark as TEXT, the portal name
 *     (IntelligenceOS) and the NEXUS logo as a hosted PNG (absolute https URL
 *     from the app's public URL). No public URL → text-only header, never a
 *     broken image. Gmail/Outlook do not render SVG or data: images.
 *   - Body: title, message (markdown → safe HTML), info card, report, button.
 *   - Footer: who sent it, why you got it, a link to the app, "do not reply".
 *   - Email-safe: tables + inline styles, max-width 640px, a @media block,
 *     every dynamic value escaped, kept well under Gmail's ~102 KB clip.
 */
import { PORTAL_AGENTS, SUPER_AGENT } from "../portals/portalAgents.js";

export const PORTAL_NAME = "IntelligenceOS";
export const MAX_EMAIL_BYTES = 95_000;

const FONT = "Arial,Helvetica,sans-serif";
const GREEN = "#15803d";
const GREEN_DARK = "#0f6b3a";
const NAVY = "#342b7c";
const SCHOOLS = [
  { label: "ISDI", bg: "#e12a7b" },
  { label: "ISME", bg: "#009fe0" },
  { label: "uGDX", bg: "#ed1a3b" },
  { label: "LAW", bg: "#CC5500" },
];

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** One line, no header injection. */
export const oneLine = (s, n) => String(s ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, n);

/** Absolute http(s) base URL, or "" when not configured. */
export const baseUrlOf = (appUrl) => (appUrl && /^https?:\/\/[^\s"'<>]+$/i.test(String(appUrl).trim()) ? String(appUrl).trim().replace(/\/+$/, "") : "");

/** Hosted PNG of an agent's avatar (public/brand/agents/<name>-<size>.png), or "" with no base URL. */
export function agentLogoUrl(appUrl, persona = SUPER_AGENT.name, size = 96) {
  const base = baseUrlOf(appUrl);
  const name = String(persona || "").toLowerCase();
  if (!base || !/^[a-z]+$/.test(name)) return "";
  return `${base}/brand/agents/${name}-${size === 192 ? 192 : 96}.png`;
}

/* ---------------- markdown → email-safe HTML ---------------- */

const P = `margin:0 0 12px;font-family:${FONT};font-size:14px;line-height:1.6;color:#1f2937`;
const LI = `margin:0 0 6px;font-family:${FONT};font-size:14px;line-height:1.6;color:#1f2937`;
const H = {
  1: `margin:18px 0 10px;font-family:${FONT};font-size:18px;font-weight:bold;color:#111827`,
  2: `margin:18px 0 8px;font-family:${FONT};font-size:16px;font-weight:bold;color:#111827`,
  3: `margin:16px 0 8px;padding-left:10px;border-left:3px solid ${GREEN};font-family:${FONT};font-size:15px;font-weight:bold;color:${GREEN_DARK}`,
};
const TD = `border:1px solid #e5e7eb;padding:8px 10px;text-align:left;vertical-align:top;font-family:${FONT};font-size:13px;line-height:1.45;color:#1f2937`;
const TH = `border:1px solid ${GREEN};padding:8px 10px;text-align:left;font-family:${FONT};font-size:12px;font-weight:bold;color:#ffffff;background:${GREEN}`;

const MENTIONS = [SUPER_AGENT, ...PORTAL_AGENTS.map((a) => ({ name: a.persona, color: a.color }))].filter((a) => a.name && a.color);
const MENTION_RE = new RegExp(`\\b(${MENTIONS.map((m) => m.name).join("|")})\\b`, "g");
const MENTION_COLOR = Object.fromEntries(MENTIONS.map((m) => [m.name, m.color]));

/** Inline markdown on ALREADY-ESCAPED text: links, bold, italic, code, agent names. */
function inline(escaped, { mentions = true } = {}) {
  const links = [];
  // [label](https://…) and bare https URLs become <a>; stash them so later rules do not touch the href.
  let s = escaped.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => {
    links.push(`<a href="${url}" style="color:${GREEN_DARK};text-decoration:underline">${label}</a>`);
    return `\u0000${links.length - 1}\u0000`;
  });
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?])/g, (m, pre, url) => {
    links.push(`<a href="${url}" style="color:${GREEN_DARK};text-decoration:underline;word-break:break-all">${url}</a>`);
    return `${pre}\u0000${links.length - 1}\u0000`;
  });
  s = s
    .replace(/`([^`\n]+)`/g, `<code style="font-family:Consolas,Menlo,monospace;font-size:12px;background:#f3f4f6;padding:1px 4px;border-radius:3px">$1</code>`)
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/__([^_\n]+)__/g, "<b>$1</b>")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1<i>$2</i>");
  if (mentions) s = s.replace(MENTION_RE, (m) => `<b style="color:${MENTION_COLOR[m]}">${m}</b>`);
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => links[Number(i)]);
}

const cells = (line) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l) || (/\|/.test(l) && /^\s*[^|]+(\|[^|]*)+$/.test(l));
const isSeparator = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);

/** An HTML table (header row + zebra rows), every cell escaped. */
export function htmlTable(columns, rows, opts = {}) {
  const head = columns.length ? `<thead><tr>${columns.map((c) => `<th style="${TH}">${inline(esc(c), opts)}</th>`).join("")}</tr></thead>` : "";
  const body = rows
    .map((r, i) => `<tr style="background:${i % 2 ? "#f9fafb" : "#ffffff"}">${r.map((c) => `<td style="${TD}">${inline(esc(c), opts)}</td>`).join("")}</tr>`)
    .join("");
  return (
    `<div style="overflow-x:auto;margin:0 0 14px">` +
    `<table class="es-t" role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;border:1px solid #e5e7eb">${head}<tbody>${body}</tbody></table></div>`
  );
}

/**
 * Markdown (as agents write it) → email-safe HTML. Text is escaped FIRST;
 * tables become real tables, so no raw `|---|` pipes reach an email.
 */
export function markdownToHtml(md, opts = {}) {
  const lines = String(md ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let para = [];
  const flush = () => {
    if (para.length) out.push(`<p style="${P}">${para.map((l) => inline(esc(l), opts)).join("<br>")}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t) {
      flush();
      continue;
    }
    // Table: a pipe row followed by a separator row (or a run of pipe rows).
    if (isTableRow(line) && (isSeparator(lines[i + 1] || "") || (/^\s*\|/.test(line) && /^\s*\|/.test(lines[i + 1] || "")))) {
      flush();
      const head = cells(line);
      let j = i + 1;
      if (isSeparator(lines[j] || "")) j++;
      const rows = [];
      while (j < lines.length && lines[j].trim() && isTableRow(lines[j]) && !isSeparator(lines[j])) rows.push(cells(lines[j++]));
      while (j < lines.length && isSeparator(lines[j])) j++;
      const width = Math.max(head.length, ...rows.map((r) => r.length));
      const pad = (r) => [...r, ...Array(Math.max(0, width - r.length)).fill("")].slice(0, width);
      out.push(htmlTable(pad(head), rows.map(pad), opts));
      i = j - 1;
      continue;
    }
    if (isSeparator(line) && /\|/.test(line)) continue; // stray separator row
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(t);
    if (h) {
      flush();
      const lvl = Math.min(3, h[1].length);
      out.push(`<div style="${H[lvl]}">${inline(esc(h[2]), opts)}</div>`);
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) {
      flush();
      out.push(`<div style="margin:16px 0;border-top:1px solid #e5e7eb;height:1px;line-height:1px">&nbsp;</div>`);
      continue;
    }
    const bullet = /^\s*[-*•]\s+(.+)$/.exec(line);
    const num = /^\s*(\d{1,3})[.)]\s+(.+)$/.exec(line);
    if (bullet || num) {
      flush();
      const ordered = Boolean(num);
      const items = [];
      let j = i;
      for (; j < lines.length; j++) {
        const b = ordered ? /^\s*\d{1,3}[.)]\s+(.+)$/.exec(lines[j]) : /^\s*[-*•]\s+(.+)$/.exec(lines[j]);
        if (b) items.push(b[1]);
        else if (lines[j].trim() && /^\s{2,}\S/.test(lines[j]) && items.length) items[items.length - 1] += ` ${lines[j].trim()}`;
        else break;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag} style="margin:0 0 12px;padding-left:22px">${items.map((it) => `<li style="${LI}">${inline(esc(it), opts)}</li>`).join("")}</${tag}>`);
      i = j - 1;
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(t);
    if (quote) {
      flush();
      out.push(`<div style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #d1d5db;background:#f9fafb;font-family:${FONT};font-size:14px;line-height:1.6;color:#374151">${inline(esc(quote[1]), opts)}</div>`);
      continue;
    }
    para.push(t);
  }
  flush();
  return out.join("");
}

/** HTML → readable plain text (the text/plain part). */
export function htmlToText(html) {
  return String(html ?? "")
    .replace(/<head[\s\S]*?<\/head>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, label) => {
      const l = label.replace(/<[^>]+>/g, "").trim();
      return l && l !== href ? `${l} (${href})` : href;
    })
    .replace(/<!--es-nt-->[\s\S]*?<!--\/es-nt-->/g, "")
    .replace(/<table class="es-t"[\s\S]*?<\/table>/gi, (t) => t.replace(/<\/(td|th)>/gi, "\u0001"))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(td|th)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|tr|h\d|ul|ol|table|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&middot;/g, "·")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((l) => l.replace(/\u0001\s*$/, "").replace(/\s*\u0001\s*/g, " — ").replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ---------------- report (report.create_report) ---------------- */

/** Report → HTML (and text) for the email body. Section bodies are markdown. */
export function renderReport(report, { maxRows = 200, skipTitle = false } = {}) {
  if (!report) return { html: "", text: "" };
  const parts = [
    `<div style="margin:22px 0 0;padding-top:18px;border-top:1px solid #e5e7eb"></div>`,
    skipTitle ? "" : `<div style="${H[1]};margin-top:0">${esc(report.title)}</div>`,
    markdownToHtml(report.summary),
    ...(report.sections || []).map((s) => `<div style="${H[3]}">${esc(s.heading)}</div>${markdownToHtml(s.body)}`),
    ...(report.tables || []).map((t) => {
      const rows = (t.rows || []).slice(0, maxRows).map((r) => r.map((c) => String(c ?? "")));
      const more = (t.rows || []).length - rows.length;
      return (
        `${t.title ? `<div style="${H[3]}">${esc(t.title)}</div>` : ""}` +
        htmlTable((t.columns || []).map(String), rows, { mentions: false }) +
        (more > 0 ? `<p style="${P};font-size:12px;color:#6b7280">${more} more row${more === 1 ? "" : "s"} not shown — open the run in IntelligenceOS for the full table.</p>` : "")
      );
    }),
  ];
  const html = parts.join("");
  return { html, text: htmlToText(html) };
}

/* ---------------- the shell ---------------- */

const badges = () =>
  SCHOOLS.map(
    (b) =>
      `<td style="padding-left:4px"><span style="display:inline-block;background:${b.bg};color:#ffffff;font-family:${FONT};font-size:10px;font-weight:bold;letter-spacing:.3px;padding:3px 6px;border-radius:3px">${b.label}</span></td>`,
  ).join("");

function header({ appUrl, agentLabel, logo: withLogo = true }) {
  // The NEXUS avatar heads EVERY email (agent and system mail alike); `logo: false` opts out.
  const logo = withLogo === false ? "" : agentLogoUrl(appUrl, SUPER_AGENT.name, 96);
  const logoCell = logo
    ? `<td width="52" style="width:52px;padding-right:12px;vertical-align:middle"><img src="${esc(logo)}" width="48" height="48" alt="${esc(SUPER_AGENT.name)}" border="0" style="display:block;border:0;outline:none;width:48px;height:48px;border-radius:24px;background:#ffffff"></td>`
    : "";
  return (
    `<tr><td class="es-pad" style="background:${GREEN};background-image:linear-gradient(135deg,${GREEN_DARK},#22a55a);padding:20px 24px 20px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>` +
    logoCell +
    `<td style="vertical-align:middle;font-family:${FONT};color:#ffffff">` +
    `<div style="font-size:15px;line-height:1.2;letter-spacing:.2px"><b>ATLAS</b> SkillTech University</div>` +
    `<div style="font-size:12px;line-height:1.4;color:#dcfce7;margin-top:2px"><b>${PORTAL_NAME}</b> &middot; ${esc(agentLabel)}</div>` +
    `</td>` +
    `<!--es-nt--><td class="es-badges" align="right" style="vertical-align:middle"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${badges()}</tr></table></td><!--/es-nt-->` +
    `</tr></table></td></tr>`
  );
}

function infoCard(facts) {
  const rows = (facts || []).filter((f) => f && f[0] && f[1] !== undefined && f[1] !== null && String(f[1]) !== "");
  if (!rows.length) return "";
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:#f0fdf4;border:1px solid #bbf7d0;border-left:4px solid ${GREEN};border-radius:8px">` +
    rows
      .map(
        ([k, v]) =>
          `<tr><td style="padding:7px 12px;width:34%;font-family:${FONT};font-size:12px;font-weight:bold;color:${GREEN_DARK};vertical-align:top">${esc(k)}</td>` +
          `<td style="padding:7px 12px;font-family:${FONT};font-size:13px;color:#1f2937;vertical-align:top">${esc(v)}</td></tr>`,
      )
      .join("") +
    `</table>`
  );
}

function button(cta) {
  if (!cta?.url || !/^https?:\/\//i.test(cta.url)) return "";
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 16px"><tr><td style="border-radius:8px;background:${NAVY}">` +
    `<a href="${esc(cta.url)}" style="display:inline-block;padding:11px 20px;font-family:${FONT};font-size:14px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px">${esc(cta.label || "Open in IntelligenceOS")}</a>` +
    `</td></tr></table>`
  );
}

const STYLE =
  `<style>` +
  `@media (max-width:640px){` +
  `.es-wrap{padding:0 !important}` +
  `.es-card{border-radius:0 !important;border-left:0 !important;border-right:0 !important}` +
  `.es-pad{padding:16px !important}` +
  `.es-title{font-size:19px !important}` +
  `.es-badges{display:none !important}` +
  `table.es-t th,table.es-t td{padding:6px 7px !important;font-size:12px !important}` +
  `}` +
  `</style>`;

/**
 * Builds a full branded email. Returns { subject, html, text }.
 *   title     – headline in the body (default: subject)
 *   message   – markdown body
 *   facts     – [[label, value], …] info card
 *   report    – a report.create_report object
 *   cta       – { label, url } button (absolute URL only)
 *   agentLabel– second line of the header (e.g. the agent's name)
 *   from      – footer "who sent it" sentence
 *   reason    – footer "why you got this" sentence
 *   logo      – false: no avatar image in the header (default: the NEXUS avatar on every email)
 */
export function buildBrandedEmail({ subject, title, message = "", facts, report, cta, agentLabel, from, reason, appUrl = "", noReply = true, logo = true }) {
  const base = baseUrlOf(appUrl);
  const finalSubject = oneLine(subject, 200) || "Update from ATLAS IntelligenceOS";
  const label = oneLine(agentLabel, 80) || `${SUPER_AGENT.name} agent`;

  const build = (maxRows) => {
    const headline = oneLine(title, 200) || finalSubject;
    const rep = renderReport(report, { maxRows, skipTitle: oneLine(report?.title, 200) === headline });
    const body =
      `<div class="es-title" style="margin:0 0 14px;font-family:${FONT};font-size:22px;font-weight:bold;line-height:1.3;color:#111827">${esc(headline)}</div>` +
      infoCard(facts) +
      markdownToHtml(message) +
      button(cta) +
      rep.html;
    const footerLines = [
      from ? esc(from) : `This is an automatic email from <b>${SUPER_AGENT.name}</b>, the ATLAS ${PORTAL_NAME} agent.`,
      reason ? esc(reason) : "",
      base ? `Open <a href="${esc(base)}" style="color:${GREEN_DARK}">ATLAS ${PORTAL_NAME}</a>` : `ATLAS ${PORTAL_NAME}`,
      `ATLAS SkillTech University &middot; ${PORTAL_NAME}${noReply ? " &middot; Please do not reply to this email." : ""}`,
    ].filter(Boolean);
    return (
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(finalSubject)}</title>${STYLE}</head>` +
      `<body style="margin:0;padding:0;background:#f3f4f6">` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6"><tr><td class="es-wrap" align="center" style="padding:24px 12px">` +
      `<table class="es-card" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb">` +
      header({ appUrl: base, agentLabel: label, logo }) +
      `<tr><td class="es-pad" style="padding:24px;font-family:${FONT}">${body}</td></tr>` +
      `<tr><td class="es-pad" style="padding:14px 24px;border-top:1px solid #e5e7eb;background:#f9fafb;font-family:${FONT};font-size:11px;line-height:1.6;color:#6b7280">${footerLines.join("<br>")}</td></tr>` +
      `</table></td></tr></table></body></html>`
    );
  };

  let html = build(200);
  for (const rows of [80, 30, 10]) {
    if (Buffer.byteLength(html, "utf8") <= MAX_EMAIL_BYTES) break;
    html = build(rows);
  }
  return { subject: finalSubject, html, text: htmlToText(html) };
}
