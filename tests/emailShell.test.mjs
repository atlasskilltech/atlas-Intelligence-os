// Branded email shell: every email kind IntelligenceOS sends. Run with: npm test
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.DATA_DIR = await mkdtemp(path.join(tmpdir(), "atlas-email-shell-"));

const { buildEmail } = await import("../src/lib/connectors/email/emailConnector.js");
const { markdownToHtml, htmlToText, buildBrandedEmail, agentLogoUrl, MAX_EMAIL_BYTES } = await import("../src/lib/email/emailShell.js");
const { nothingToReport, mailHash, sentRecently, recordSent, DEDUPE_WINDOW_MS } = await import("../src/lib/email/emailDedupe.js");
const { EXECUTORS } = await import("../src/lib/connectors/index.js");
const { PORTAL_AGENTS, SUPER_AGENT } = await import("../src/lib/portals/portalAgents.js");

const BASE = "https://os.atlas.test";
const report = {
  title: "Agent Network briefing",
  summary: "**3** portals healthy, ORIN needs attention.",
  sections: [{ heading: "Procurement", body: "- PO backlog: 4\n- Oldest: 9 days" }],
  tables: [{ title: "Stock", columns: ["Product", "Days Left"], rows: [["<b>Paper</b>", "3"], ["Toner & ink", "1"]] }],
};
const KINDS = {
  briefing: (appUrl) =>
    buildEmail({ subject: "Agent Network briefing — 19 Dec", message: "Good morning.\n\n| Portal | State |\n|---|---|\n| ORIN | 2 waiting |\n| NOVA | ok |", report, agentName: "Network daily briefing", runId: "run_1", appUrl }),
  watcher: (appUrl) => buildEmail({ subject: "Agent Network alert", message: "## Needs attention\n\n- **KAIRO** is unreachable (`HTTP 502`)\n- <script>alert(1)</script>", agentName: "Network watcher", appUrl }),
  approval: (appUrl) =>
    buildEmail({ subject: "Approval needed: X", title: "Approval needed: X", message: "Hello **Asha**,", facts: [["Agent", "X <y>"]], cta: appUrl ? { label: "Review", url: `${appUrl}/runs/r1` } : null, agentName: "X", appUrl }),
  test: (appUrl) => buildEmail({ subject: "IntelligenceOS test email", message: "This is a test.", facts: [["From", "a@b.c"]], agentName: "Email sender settings", appUrl }),
};

afterEach(() => {
  for (const k of ["SENDGRID_API_KEY", "SENDGRID_FROM_EMAIL"]) delete process.env[k];
});

for (const [kind, make] of Object.entries(KINDS)) {
  test(`email kind "${kind}": branded header, logo, footer, escaped, no pipes, small`, () => {
    const m = make(BASE);
    assert.match(m.html, /<b>ATLAS<\/b> SkillTech University/, "wordmark as text");
    assert.match(m.html, /<b>IntelligenceOS<\/b>/, "portal name");
    assert.match(m.html, /<img src="https:\/\/os\.atlas\.test\/brand\/agents\/nexus-96\.png" width="48" height="48" alt="NEXUS" border="0"/);
    assert.match(m.html, /@media \(max-width:640px\)/);
    assert.match(m.html, /Please do not reply/);
    assert.match(m.html, /automatic email from/);
    assert.doesNotMatch(m.html, /\|\s*-{2,}|\|---/, "no markdown table separator");
    assert.doesNotMatch(m.html + m.text, /\| ?(Portal|Product) ?\|/, "no raw pipe rows in html or text");
    assert.doesNotMatch(m.html, /<script>|<b>Paper|X <y>/, "dynamic values escaped");
    assert.ok(Buffer.byteLength(m.html, "utf8") < 100_000);
    assert.ok(m.text.length > 20 && !/<(td|th|tr|div|table|p|style)[ >]/i.test(m.text), "plain-text part derived from HTML");

    const plain = make("");
    assert.doesNotMatch(plain.html, /<img /, "no broken image without a base URL");
    assert.match(plain.html, /<b>ATLAS<\/b> SkillTech University/);
  });
}

test("markdown: tables, lists, bold, links, headings become HTML; agent names get their colour", () => {
  const h = markdownToHtml("# Title\n\nSee [the run](https://x.test/a?b=1&c=2) and **bold**.\n\n| A | B |\n|:--|--:|\n| 1 | 2 |\n\n1. one\n2. two\n\nORIN said hi");
  assert.match(h, /<table class="es-t"/);
  assert.match(h, /<th [^>]*>A<\/th>/);
  assert.match(h, /<a href="https:\/\/x\.test\/a\?b=1&amp;c=2"/);
  assert.match(h, /<b>bold<\/b>/);
  assert.match(h, /<ol /);
  const orin = PORTAL_AGENTS.find((a) => a.persona === "ORIN");
  assert.match(h, new RegExp(`<b style="color:${orin.color}">ORIN</b>`));
  assert.doesNotMatch(h, /\|/);
  assert.doesNotMatch(markdownToHtml("[x](javascript:alert(1))"), /href="javascript/i);
});

test("htmlToText keeps links and table cells readable", () => {
  const t = htmlToText(markdownToHtml("| A | B |\n|---|---|\n| 1 | 2 |\n\nGo [here](https://x.test)"));
  assert.match(t, /A — B/);
  assert.match(t, /here \(https:\/\/x\.test\)/);
});

test("logo PNGs exist for NEXUS and every portal agent; URL is absolute https", () => {
  for (const name of [SUPER_AGENT.name, ...PORTAL_AGENTS.map((a) => a.persona)]) {
    for (const size of [96, 192]) assert.ok(existsSync(path.join("public/brand/agents", `${name.toLowerCase()}-${size}.png`)), `${name} ${size}`);
  }
  assert.equal(agentLogoUrl("https://os.atlas.test/", "NEXUS"), "https://os.atlas.test/brand/agents/nexus-96.png");
  assert.equal(agentLogoUrl("", "NEXUS"), "");
  assert.equal(agentLogoUrl("javascript:x", "NEXUS"), "");
});

test("system mail (no agent) carries the NEXUS avatar; logo:false opts out", () => {
  const sys = buildBrandedEmail({ subject: "Approval needed", message: "Please review.", from: "Sent by ATLAS IntelligenceOS approvals.", appUrl: BASE });
  assert.match(sys.html, /<img src="https:\/\/os\.atlas\.test\/brand\/agents\/nexus-96\.png" width="48" height="48" alt="NEXUS" border="0"/);
  assert.match(sys.html, /Sent by ATLAS IntelligenceOS approvals\./);
  assert.doesNotMatch(sys.html, /automatic email from/, "system footer keeps its own sender line");
  const none = buildBrandedEmail({ subject: "No image", message: "m", appUrl: BASE, logo: false });
  assert.doesNotMatch(none.html, /<img /);
  assert.match(none.html, /<b>ATLAS<\/b> SkillTech University/);
});

test("public/brand stays outside the login gate (email images load)", async () => {
  const proxy = await readFile("src/proxy.js", "utf8");
  assert.match(proxy, /brand\//);
});

test("oversized reports are trimmed under the Gmail clip limit", () => {
  const rows = Array.from({ length: 600 }, (_, i) => [`Item ${i} ${"x".repeat(80)}`, String(i), "note ".repeat(10)]);
  const m = buildBrandedEmail({ subject: "Big", message: "m", report: { title: "T", summary: "s", tables: [{ columns: ["A", "B", "C"], rows }] }, appUrl: BASE });
  assert.ok(Buffer.byteLength(m.html, "utf8") <= MAX_EMAIL_BYTES + 5000);
  assert.match(m.html, /more rows not shown/);
});

test("watcher noise: 'nothing needs you' is not emailed; identical alert is not re-sent within 24 h", async () => {
  assert.equal(nothingToReport("All agents healthy."), true);
  assert.equal(nothingToReport("Nothing needs you right now."), true);
  assert.equal(nothingToReport("All agents healthy.", { title: "r" }), false);
  assert.equal(nothingToReport("ORIN is unreachable."), false);
  const h = mailHash({ subject: "s", text: "t" });
  const now = Date.now();
  assert.equal(await sentRecently("ag_1", h, now), false);
  await recordSent("ag_1", h, now);
  assert.equal(await sentRecently("ag_1", h, now + 1000), true);
  assert.equal(await sentRecently("ag_2", h, now + 1000), false);
  assert.equal(await sentRecently("ag_1", h, now + DEDUPE_WINDOW_MS + 1), false);

  process.env.SENDGRID_API_KEY = "SG.test-key-123456";
  const tool = EXECUTORS["email.email_owner"];
  const out = await tool.execute({ subject: "Watcher", message: "All agents healthy." }, { run: { id: "r", agentId: "ag_3", agentName: "W", ownerId: "u", ownerEmail: "o@atlas.test", mode: "live" }, getReports: () => [] });
  assert.equal(out.sent, false);
  assert.match(out.skipped, /nothing/);
});
