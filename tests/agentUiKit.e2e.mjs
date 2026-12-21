// End-to-end test of the shared agent page kit (public/agent-ui) against the reference
// mock of its contract (tools/agent-ui-demo/mock-server.mjs). Run: npm run test:kit
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer, createState } from "../tools/agent-ui-demo/mock-server.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
let browser, server, state, base;

before(async () => {
  state = createState();
  server = createServer(state);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open(path = "/", viewport = { width: 1400, height: 900 }) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  page.on("dialog", (d) => d.dismiss());
  await page.goto(base + path);
  await page.waitForSelector(".aui-noticed-item");
  return { page, errors };
}
const calls = (re, method) => state.log.filter((c) => re.test(c.path) && (!method || c.method === method));

test("boot: header, every rail section and the canonical labels", async () => {
  const { page, errors } = await open();
  const text = await page.textContent(".aui");
  for (const label of ["AILA", "ATLAS Intelligent Lead Assistant", "Ready", "3 of 200 questions today", "New chat", "Re-read", "What I can do", "Connect AI tools", "Settings",
    "History", "Waiting for you", "Inbox", "Missions", "Runs by itself", "29/32", "What AILA did", "What I remember",
    "What I noticed", "Prepare fix", "Chat", "Agent", "Ask me first", "Just do it", "Replies in", "Report", "Text", "Talk",
    "Enter to send", "AILA can be wrong — check figures that matter", "I only see what you can open"]) {
    assert.ok(text.includes(label), `missing label: ${label}`);
  }
  assert.match(await page.textContent(".aui-greet"), /^Good (morning|afternoon|evening), Prasun! I'm AILA\.$/);
  assert.equal(await page.textContent(".aui-sec[data-sec=waiting] .aui-count"), "2");
  assert.deepEqual(errors, []);
  await page.close();
});

test("ask: Enter sends; table, chips, link and history update; files go as multipart", async () => {
  const { page } = await open();
  await page.fill(".aui-textarea", "Which leads are untouched?");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".aui-table-wrap");
  assert.equal(await page.locator(".aui-table-wrap tbody tr").count(), 2);
  assert.ok(await page.isVisible("text=Reassign them"));
  assert.ok(await page.isVisible(".aui-agent a[href='/leads?untouched=1']"));
  assert.match(await page.textContent(".aui-usage"), /4 of 200/);
  await page.waitForSelector(".aui-hist.aui-current");
  const ask = calls(/\/ui\/ask$/).at(-1);
  assert.equal(ask.body.mode, "agent");
  assert.equal(ask.body.act, "ask");
  assert.equal(ask.csrf, "demo-token");
  // attach → multipart with the file
  await page.setInputFiles(".aui-composer input[type=file]", { name: "leads.csv", mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2") });
  assert.ok(await page.isVisible(".aui-file >> text=leads.csv"));
  await page.fill(".aui-textarea", "Look at this");
  await page.click(".aui-send");
  await page.waitForSelector("text=I read 1 file(s): leads.csv");
  assert.equal(await page.locator(".aui-file").count(), 0, "file chips cleared");
  await page.close();
});

test("server text is never HTML: a script-looking answer renders as text", async () => {
  const { page } = await open();
  await page.fill(".aui-textarea", '<img src=x onerror="window.pwned=1"> [x](javascript:alert(1))');
  await page.keyboard.press("Enter");
  await page.waitForSelector("text=You asked:");
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await page.locator(".aui-agent img").count(), 0);
  assert.equal(await page.locator(".aui-agent a[href^='javascript']").count(), 0);
  await page.close();
});

test("Chat mode hands off to Agent mode; the proposal is confirmed in the chat", async () => {
  const { page } = await open();
  await page.click(".aui-seg >> text=💬 Chat");
  assert.match(await page.textContent(".aui-hint"), /Chat mode: I only answer/);
  await page.fill(".aui-textarea", "Reassign the idle leads");
  await page.keyboard.press("Enter");
  await page.click("text=Switch to Agent mode and do it");
  await page.waitForSelector(".aui-log .aui-proposal >> text=Confirm");
  assert.equal(calls(/\/ui\/prefs$/, "PUT").at(-1).body.mode, "agent");
  await page.click(".aui-log .aui-proposal >> text=Confirm");
  await page.waitForSelector(".aui-log .aui-proposal .aui-st-done");
  assert.ok(calls(/\/ui\/proposals\/[^/]+\/confirm$/, "POST").length >= 1);
  await page.close();
});

test("Waiting for you: approve and say no with a note; decided tab", async () => {
  const { page } = await open();
  await page.click(".aui-sec[data-sec=waiting] .aui-link");
  await page.waitForSelector(".aui-drawer .aui-proposal");
  const before = await page.locator(".aui-drawer .aui-proposal").count();
  await page.locator(".aui-drawer .aui-proposal").first().locator("text=Say no").click();
  await page.fill(".aui-modal textarea", "Mumbai team owns these");
  await page.click(".aui-modal button.aui-primary");
  await page.waitForSelector(".aui-drawer .aui-st-cancelled");
  const rej = calls(/\/ui\/waiting\/[^/]+\/reject$/, "POST").at(-1);
  assert.equal(rej.body.note, "Mumbai team owns these");
  await page.locator(".aui-drawer .aui-proposal button:has-text('Approve')").first().click();
  await page.waitForSelector(".aui-drawer .aui-st-done");
  await page.click(".aui-drawer .aui-seg >> text=Already decided");
  await page.waitForSelector(".aui-drawer .aui-proposal .aui-st-cancelled");
  assert.ok(before >= 1);
  await page.close();
});

test("What I noticed: Prepare fix creates a proposal; Re-read refreshes the time", async () => {
  const { page } = await open();
  await page.click(".aui-noticed >> text=↻ Re-read");
  await page.waitForSelector(".aui-noticed-item");
  assert.ok(calls(/\/ui\/noticed$/).some((c) => c.query.refresh === "1"));
  const n = state.waiting.length;
  await page.click("text=Prepare fix →");
  await page.waitForSelector(".aui-log .aui-proposal >> text=Remind counsellors with unopened leads");
  assert.equal(state.waiting.length, n + 1);
  assert.equal(await page.isVisible(".aui-welcome"), false, "the conversation takes the space");
  await page.close();
});

test("Missions: create from the form, run now, pause", async () => {
  const { page } = await open();
  await page.click(".aui-sec[data-sec=missions] >> text=＋ New");
  await page.fill(".aui-drawer input[aria-label=Name]", "Morning untouched leads");
  await page.fill(".aui-drawer textarea", "List leads untouched for 24 h by counsellor");
  await page.selectOption(".aui-drawer select", "weekdays 09:00");
  await page.check(".aui-drawer input[type=checkbox]");
  await page.click(".aui-drawer >> text=Save");
  await page.waitForSelector(".aui-drawer >> text=Morning untouched leads");
  const created = calls(/\/ui\/missions$/, "POST").at(-1).body;
  assert.deepEqual(created, { name: "Morning untouched leads", prompt: "List leads untouched for 24 h by counsellor", schedule: "weekdays 09:00", mayPrepare: true });
  const row = page.locator(".aui-drawer .aui-mission", { hasText: "Morning untouched leads" });
  await row.locator("text=Run now").click();
  await page.waitForSelector(".aui-toast >> text=ran: all clear");
  await row.locator("text=Pause").click();
  await page.waitForSelector(".aui-drawer .aui-mission:has-text('Morning untouched leads') >> text=Resume");
  await page.close();
});

test("History: all users opens someone else's chat read-only; rename my chat", async () => {
  const { page } = await open();
  await page.click(".aui-sec[data-sec=history] .aui-seg >> text=All users");
  await page.click(".aui-hist-open >> text=Komal's follow-ups");
  await page.waitForSelector(".aui-banner >> text=someone else's chat");
  assert.ok(await page.evaluate(() => document.querySelector(".aui").classList.contains("aui-readonly")));
  await page.click("text=Back to my chat");
  await page.click(".aui-sec[data-sec=history] .aui-seg >> text=Mine");
  await page.click(".aui-sec[data-sec=history] .aui-link");
  await page.locator(".aui-drawer .aui-hist", { hasText: "Create a CRM support ticket" }).locator("text=Rename").click();
  await page.fill(".aui-modal input", "CRM ticket — filters");
  await page.click(".aui-modal >> text=Save");
  await page.waitForSelector(".aui-drawer >> text=CRM ticket — filters");
  await page.close();
});

test("Memory: teach and forget; Ask me first / Just do it is stored, a refusal reverts it", async () => {
  const { page } = await open();
  await page.click(".aui-sec[data-sec=memory] .aui-link");
  await page.fill(".aui-drawer input[aria-label='Teach AILA']", "My target is 40 admissions a month.");
  await page.click(".aui-drawer button[type=submit]");
  await page.waitForSelector(".aui-drawer >> text=My target is 40 admissions a month.");
  await page.locator(".aui-drawer li", { hasText: "My target is 40" }).locator("text=Forget").click();
  await page.waitForFunction(() => !document.querySelector(".aui-drawer").textContent.includes("My target is 40"));
  await page.keyboard.press("Escape");
  await page.click(".aui-seg >> text=Just do it");
  assert.match(await page.textContent(".aui-hint"), /Just do it: safe changes go ahead/);
  await page.waitForFunction(() => true);
  assert.equal(calls(/\/ui\/prefs$/, "PUT").at(-1).body.act, "do");
  state.denyDo = true;
  await page.click(".aui-seg >> text=Ask me first");
  await page.click(".aui-seg >> text=Just do it");
  await page.waitForSelector(".aui-toast >> text=Your role can't use Just do it");
  assert.match(await page.textContent(".aui-hint"), /Ask me first/);
  state.denyDo = false;
  await page.close();
});

test("small screens: the rail is a drawer behind ☰; launcher opens the agent on other pages", async () => {
  const { page } = await open("/", { width: 390, height: 800 });
  assert.equal(await page.isVisible(".aui-rail"), false);
  await page.click(".aui-rail-toggle");
  assert.equal(await page.isVisible(".aui-rail"), true);
  await page.close();
  const other = await browser.newPage();
  await other.goto(base + "/other.html");
  await other.click(".aui-launcher");
  await other.waitForSelector(".aui-slide iframe");
  const frame = other.frame({ url: /embed=1/ });
  await frame.waitForSelector(".aui-embed .aui-noticed-item");
  await other.close();
});
