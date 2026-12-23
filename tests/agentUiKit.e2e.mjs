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
  browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
});
after(async () => {
  await browser?.close();
  server?.close();
});

async function open(path = "/", viewport = { width: 1400, height: 900 }, ready = ".aui-noticed-item") {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  page.on("dialog", (d) => d.dismiss());
  await page.goto(base + path);
  await page.waitForSelector(ready);
  return { page, errors };
}
const calls = (re, method) => state.log.filter((c) => re.test(c.path) && (!method || c.method === method));

test("boot: header, every rail section and the canonical labels", async () => {
  const { page, errors } = await open();
  const text = await page.textContent(".aui");
  for (const label of ["AILA", "ATLAS Intelligent Lead Assistant", "Ready", "3 of 200 questions today", "New chat", "Re-read", "What I can do", "Connect AI tools", "Settings",
    "History", "Waiting for you", "Inbox", "Missions", "Workflows", "29/32", "Activity", "Memory",
    "What I noticed", "Prepare fix", "Chat", "Agent", "Ask me first", "Just do it", "Replies in", "Report", "Text", "Talk",
    "Enter to send", "AILA can be wrong — check figures that matter", "I only see what you can open"]) {
    assert.ok(text.includes(label), `missing label: ${label}`);
  }
  assert.match(await page.textContent(".aui-greet"), /^Good (morning|afternoon|evening), Prasun! I'm AILA\.$/);
  assert.equal(await page.textContent(".aui-nav [data-nav=waiting] .aui-count"), "2");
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
  await page.click(".aui-composer .aui-seg >> [role=radio]:text-is(\"Chat\")");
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
  await page.click(".aui-nav [data-nav=waiting]");
  await page.waitForSelector(".aui-page .aui-proposal");
  const before = await page.locator(".aui-page .aui-proposal").count();
  await page.locator(".aui-page .aui-proposal").first().locator("text=Say no").click();
  await page.fill(".aui-modal textarea", "Mumbai team owns these");
  await page.click(".aui-modal button.aui-primary");
  await page.waitForSelector(".aui-page .aui-st-cancelled");
  const rej = calls(/\/ui\/waiting\/[^/]+\/reject$/, "POST").at(-1);
  assert.equal(rej.body.note, "Mumbai team owns these");
  await page.locator(".aui-page .aui-proposal button:has-text('Approve')").first().click();
  await page.waitForSelector(".aui-page .aui-st-done");
  await page.click(".aui-page .aui-seg >> text=Already decided");
  await page.waitForSelector(".aui-page .aui-proposal .aui-st-cancelled");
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
  await page.click(".aui-nav [data-nav=missions]"); await page.click(".aui-page >> text=＋ New mission");
  await page.fill(".aui-page input[aria-label=Name]", "Morning untouched leads");
  await page.fill(".aui-page textarea", "List leads untouched for 24 h by counsellor");
  await page.selectOption(".aui-page select", "weekdays 09:00");
  await page.check(".aui-page input[type=checkbox]");
  await page.click(".aui-page >> text=Save");
  await page.waitForSelector(".aui-page >> text=Morning untouched leads");
  const created = calls(/\/ui\/missions$/, "POST").at(-1).body;
  assert.deepEqual(created, { name: "Morning untouched leads", prompt: "List leads untouched for 24 h by counsellor", schedule: "weekdays 09:00", mayPrepare: true, onlyWhenAlert: true });
  const row = page.locator(".aui-page .aui-mission", { hasText: "Morning untouched leads" });
  await row.locator("text=Run now").click();
  await page.waitForSelector(".aui-toast >> text=ran: all clear");
  await row.locator("text=Pause").click();
  await page.waitForSelector(".aui-page .aui-mission:has-text('Morning untouched leads') >> text=Resume");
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
  await page.click(".aui-nav [data-nav=history]");
  await page.locator(".aui-page .aui-hist", { hasText: "Create a CRM support ticket" }).locator("text=Rename").click();
  await page.fill(".aui-modal input", "CRM ticket — filters");
  await page.click(".aui-modal >> text=Save");
  await page.waitForSelector(".aui-page >> text=CRM ticket — filters");
  await page.close();
});

test("Memory: teach and forget; Ask me first / Just do it is stored, a refusal reverts it", async () => {
  const { page } = await open();
  await page.click(".aui-nav [data-nav=memory]");
  await page.fill(".aui-page input[aria-label='Teach AILA']", "My target is 40 admissions a month.");
  await page.click(".aui-page button[type=submit]");
  await page.waitForSelector(".aui-page >> text=My target is 40 admissions a month.");
  await page.locator(".aui-page li", { hasText: "My target is 40" }).locator("text=Forget").click();
  await page.waitForFunction(() => !document.querySelector(".aui-page").textContent.includes("My target is 40"));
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

// ---------------- v1.1
test("v1.1: boot.schedules and limits.missionChars shape the mission form; ＋ New hides without canCreate", async () => {
  state.bootExtra = { schedules: [{ value: "daily 08:00", text: "Every day at 08:00" }, { value: "hourly :15", text: "Every hour at :15" }], limits: { maxChars: 4000, maxFiles: 5, accept: ".csv", missionChars: 3000 } };
  const { page, errors } = await open();
  await page.click(".aui-nav [data-nav=missions]"); await page.click(".aui-page >> text=＋ New mission");
  const opts = await page.$$eval(".aui-page select option", (os) => os.map((o) => o.value));
  assert.deepEqual(opts, ["daily 08:00", "hourly :15"]);
  assert.equal(await page.getAttribute(".aui-page textarea", "maxlength"), "3000");
  await page.close();
  state.bootExtra = {};
  const keep = state.missionsCanCreate;
  state.missionsCanCreate = false;
  const second = await open();
  await second.page.click(".aui-nav [data-nav=missions]");
  await second.page.waitForSelector(".aui-page .aui-page-body");
  await second.page.waitForTimeout(300);
  assert.equal(await second.page.locator(".aui-page >> text=＋ New mission").count(), 0);
  state.missionsCanCreate = keep;
  assert.deepEqual(errors, []);
  await second.page.close();
});

test("v1.1: a fix with several proposals shows them all; Re-read after a chat opens What I noticed in a drawer", async () => {
  state.noticed.push({ id: "n3", severity: "medium", title: "3 leads have no owner", text: "", ask: "", fix: true, multi: true });
  const { page } = await open();
  await page.locator(".aui-noticed-item", { hasText: "3 leads have no owner" }).locator("text=Prepare fix →").click();
  await page.waitForSelector(".aui-log .aui-proposal >> text=Assign 3 unowned leads");
  assert.equal(await page.locator(".aui-log .aui-proposal").count(), 2);
  assert.equal(await page.isVisible(".aui-welcome"), false);
  await page.click(".aui-head [aria-label=\"Re-read\"]");
  await page.waitForSelector(".aui-page .aui-noticed-item");
  state.noticed.pop();
  await page.close();
});

test("v1.1: deep links ?open=missions, ?open=waiting&focus=, ?q= only fills; hooks headerActions and ask; X-Requested-With", async () => {
  let { page } = await open("/?open=missions", undefined, ".aui-page h2");
  await page.waitForSelector(".aui-page >> text=AILA hourly watcher");
  await page.close();
  state.waiting.push(state.proposalFor("pf", { title: "Focus me" }));
  ({ page } = await open("/?open=waiting&focus=pf", undefined, ".aui-page h2"));
  await page.waitForSelector(".aui-page .aui-proposal.aui-focus[data-id=pf]");
  await page.close();
  const before = calls(/\/ui\/ask$/, "POST").length;
  ({ page } = await open("/?q=" + encodeURIComponent("Which leads are idle?")));
  assert.equal(await page.inputValue(".aui-textarea"), "Which leads are idle?");
  assert.equal(calls(/\/ui\/ask$/, "POST").length, before, "a link never sends by itself");
  await page.close();
  ({ page } = await open("/?hdr=1&ask=" + encodeURIComponent("Show my follow-ups for today"), undefined, ".aui-head"));
  await page.waitForSelector(".aui-log .aui-msg.aui-agent");
  assert.equal(calls(/\/ui\/ask$/, "POST").length, before + 1);
  await page.click(".aui-head >> text=Open my panel");
  assert.equal(await page.title(), "panel opened");
  const api = state.log.filter((c) => c.path.startsWith("/ui/")).slice(-5);
  assert.ok(api.length && api.every((c) => c.xrw === "AtlasAgentUI"), JSON.stringify(api.map((c) => [c.path, c.xrw])));
  await page.close();
});

test("v1.1: notice banner, chips as {label, send}, agent-made cards don't say Asked by", async () => {
  state.bootExtra = { notice: { text: "Maintenance tonight at 10 pm", tone: "warn" } };
  const { page } = await open();
  assert.equal(await page.textContent(".aui-notice-warn"), "Maintenance tonight at 10 pm");
  state.bootExtra = {};
  state.waiting.push(state.proposalFor("pa", { title: "Watcher fix", agentOriginated: true, requestedBy: { name: "Prasun" } }));
  await page.click(".aui-nav [data-nav=waiting]");
  await page.waitForSelector(".aui-page .aui-proposal >> text=Watcher fix");
  const agentMade = await page.$$eval(".aui-page .aui-proposal", (cs) => cs.filter((c) => /prepared this/.test(c.textContent)).map((c) => /Asked by/.test(c.textContent)));
  assert.ok(agentMade.length && agentMade.every((x) => x === false));
  await page.close();
});

test("v1.1: server voice — Talk records, /voice/transcribe sends the words, /voice/speak plays the answer", async () => {
  state.bootExtra = { voice: { server: true } };
  const { page, errors } = await open("/?talk=1");
  await page.click(".aui-mic");
  await page.waitForSelector(".aui-voice-listening");
  await page.waitForTimeout(400);
  await page.click(".aui-mic");
  await page.waitForSelector(".aui-log .aui-user >> text=Show my follow-ups for today");
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(calls(/\/ui\/voice\/transcribe$/, "POST").length >= 1, true);
  assert.equal(calls(/\/ui\/voice\/speak$/, "POST").length >= 1, true);
  assert.equal(calls(/\/ui\/voice\/speak$/, "POST").at(-1).body.lang, "en-IN");
  state.bootExtra = {};
  assert.deepEqual(errors, []);
  await page.close();
});

test("v1.1: launcher key — Alt+A opens and Esc closes the slide-over; destroy() removes it all", async () => {
  const other = await browser.newPage();
  await other.goto(base + "/other.html");
  await other.keyboard.press("Alt+KeyA");
  await other.waitForSelector(".aui-slide iframe");
  await other.keyboard.press("Escape");
  await other.waitForSelector(".aui-slide", { state: "detached" });
  const same = await other.evaluate(() => AtlasAgentUI.launcher({ href: "/" }) === AtlasAgentUI.launcher({ href: "/" }));
  assert.equal(same, true);
  await other.evaluate(() => AtlasAgentUI.launcher().destroy());
  assert.equal(await other.locator(".aui-launcher").count(), 0);
  await other.keyboard.press("Alt+KeyA");
  await other.waitForTimeout(200);
  assert.equal(await other.locator(".aui-slide").count(), 0, "the key listener is gone");
  await other.close();
});

// ---------------- v1.2
test("v1.2: inside a portal layout the composer is on screen without scrolling the page", async () => {
  for (const viewport of [{ width: 1793, height: 862 }, { width: 1366, height: 700 }]) {
    const { page, errors } = await open("/portal.html", viewport);
    const box = await page.locator(".aui-composer").boundingBox();
    assert.ok(box.y + box.height <= viewport.height, `composer bottom ${box.y + box.height} within ${viewport.height}`);
    assert.ok(await page.isVisible(".aui-textarea"));
    const head = await page.locator(".aui-head").boundingBox();
    assert.ok(head.height < 110, `header stays one row (${head.height}px)`);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test("v1.2: open / hide the side panel, each section, suggestions and What I noticed — kept after reload", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(base + "/");
  await page.waitForSelector(".aui-noticed-item");
  // a rail section
  await page.click(".aui-sec[data-sec=history] .aui-fold");
  assert.equal(await page.isVisible(".aui-sec[data-sec=history] .aui-sec-body"), false);
  assert.equal(await page.getAttribute(".aui-sec[data-sec=history] .aui-fold", "aria-expanded"), "false");
  // suggestions and What I noticed
  await page.click(".aui-suggest-toggle");
  assert.equal(await page.isVisible(".aui-cards"), false);
  await page.click(".aui-noticed-head .aui-fold");
  assert.equal(await page.isVisible(".aui-noticed-item"), false);
  // the whole side panel
  await page.click(".aui-rail-toggle");
  assert.equal(await page.isVisible(".aui-rail"), false);
  await page.reload();
  await page.waitForSelector(".aui-noticed-head");
  assert.equal(await page.isVisible(".aui-rail"), false, "rail stays hidden");
  assert.equal(await page.isVisible(".aui-cards"), false, "suggestions stay hidden");
  assert.equal(await page.isVisible(".aui-noticed-item"), false, "What I noticed stays folded");
  await page.click(".aui-rail-toggle");
  assert.equal(await page.isVisible(".aui-rail"), true);
  assert.equal(await page.isVisible(".aui-sec[data-sec=history] .aui-sec-body"), false, "history stays folded");
  await page.click(".aui-sec[data-sec=history] .aui-fold");
  await page.click(".aui-suggest-toggle");
  await page.click(".aui-noticed-head .aui-fold");
  assert.equal(await page.isVisible(".aui-sec[data-sec=history] .aui-sec-body"), true);
  assert.equal(await page.isVisible(".aui-cards"), true);
  assert.equal(await page.isVisible(".aui-noticed-item"), true);
  // a rail hidden on a big screen still opens as a drawer on a phone
  await page.click(".aui-rail-toggle");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.click(".aui-rail-toggle");
  assert.equal(await page.isVisible(".aui-rail"), true);
  await ctx.close();
});

// ---------------- v1.3
test("v1.3: one menu bar opens each section as its own page; ?open= deep-links; the rail keeps only History", async () => {
  const { page, errors } = await open();
  const labels = await page.$$eval(".aui-nav .aui-nav-label", (ls) => ls.map((l) => l.textContent));
  assert.deepEqual(labels, ["Chat", "Waiting for you", "Inbox", "Missions", "Workflows", "Activity", "History", "Memory", "What I noticed", "What I can do"]);
  assert.deepEqual(await page.$$eval(".aui-rail .aui-sec", (ss) => ss.map((s) => s.dataset.sec)), ["history"]);
  await page.click(".aui-nav [data-nav=automations]");
  await page.waitForSelector(".aui-page h2 >> text=Workflows");
  assert.equal(await page.isVisible(".aui-composer"), false);
  assert.match(page.url(), /[?&]open=automations/);
  assert.equal(await page.getAttribute(".aui-nav [data-nav=automations]", "aria-current"), "page");
  await page.click(".aui-page >> text=← Back to chat");
  assert.equal(await page.isVisible(".aui-composer"), true);
  assert.doesNotMatch(page.url(), /open=/);
  await page.close();
  const deep = await open("/?open=missions", undefined, ".aui-page h2");
  await deep.page.waitForSelector(".aui-page h2 >> text=Missions");
  await deep.page.keyboard.press("Escape");
  assert.equal(await deep.page.isVisible(".aui-composer"), true);
  assert.deepEqual(errors, []);
  assert.deepEqual(deep.errors, []);
  await deep.page.close();
});

// ---------------- v1.4
test("v1.4: with features.pages every section has its own address (/workflows, /missions …)", async () => {
  state.bootExtra = { features: { inbox: true, automations: true, report: true, allUsers: true, rebuildMemory: true, orgMemory: true, pages: true } };
  const { page, errors } = await open("/automations", undefined, ".aui-page h2");
  await page.waitForSelector(".aui-page h2 >> text=Workflows");
  assert.equal(await page.getAttribute(".aui-nav [data-nav=missions]", "href"), "/missions");
  assert.equal(await page.getAttribute(".aui-nav [data-nav=chat]", "href"), "/");
  await page.click(".aui-nav [data-nav=missions]");
  await page.waitForSelector(".aui-page h2 >> text=Missions");
  assert.equal(new URL(page.url()).pathname, "/missions");
  await page.click(".aui-nav [data-nav=automations]");
  assert.equal(new URL(page.url()).pathname, "/workflows");
  await page.reload();
  await page.waitForSelector(".aui-page h2 >> text=Workflows");
  await page.click(".aui-page >> text=← Back to chat");
  assert.equal(new URL(page.url()).pathname, "/");
  assert.deepEqual(errors, []);
  state.bootExtra = {};
  await page.close();
});

// ---------------- v1.5
test("v1.5: ＋ New workflow prepares a draft right on the Workflows page; every section has search / filter / sort", async () => {
  const { page, errors } = await open("/?open=automations", undefined, ".aui-page h2");
  await page.waitForSelector(".aui-page .aui-tools");
  await page.fill(".aui-page .aui-tools-q", "zzz-no-such");
  await page.waitForSelector(".aui-page >> text=Nothing matches the search or filter.");
  await page.fill(".aui-page .aui-tools-q", "");
  await page.click(".aui-page >> text=＋ New workflow");
  await page.fill(".aui-page textarea[aria-label='Describe the workflow']", "Remind the student a day before an interview");
  assert.equal(await page.isChecked(".aui-page .aui-check input"), true, "only when something new: on by default");
  await page.click(".aui-page >> text=Prepare draft");
  await page.waitForSelector(".aui-page .aui-proposal");
  const sent = state.log.filter((c) => c.path === "/ui/ask").pop();
  assert.match(JSON.stringify(sent), /ONLY when it finds something new/);
  assert.equal(await page.isVisible(".aui-composer"), false, "stays on the page, not the chat");
  for (const id of ["waiting", "inbox", "missions", "activity", "history"]) {
    await page.click(`.aui-nav [data-nav=${id}]`);
    await page.waitForSelector(".aui-page .aui-tools");
  }
  await page.click(".aui-nav [data-nav=missions]");
  await page.waitForSelector(".aui-page .aui-mission");
  await page.click(".aui-page .aui-tools >> text=\"Off\"");
  await page.waitForSelector(".aui-page .aui-mission >> text=AILA hourly watcher");
  await page.fill(".aui-page .aui-tools-q", "zzz");
  await page.waitForSelector(".aui-page >> text=Nothing matches the search or filter.");
  await page.fill(".aui-page .aui-tools-q", "");
  await page.click(".aui-page .aui-tools >> text=\"All\"");
  await page.click(".aui-nav [data-nav=memory]");
  await page.waitForSelector(".aui-page input[aria-label='Search memory']");
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------- v1.7
test("v1.7: a workflow the portal marks canToggle is switched on / off right on the Workflows page", async () => {
  const { page, errors } = await open("/?open=automations", undefined, ".aui-page h2");
  await page.waitForSelector(".aui-page >> text=Welcome WhatsApp on new lead");
  assert.equal(await page.locator(".aui-page button[aria-label='Switch off Portal sync (read only)']").count(), 0, "no switch without canToggle");
  await page.click(".aui-page button[aria-label='Switch off Welcome WhatsApp on new lead']");
  await page.waitForSelector(".aui-page button[aria-label='Switch on Welcome WhatsApp on new lead']");
  const sent = state.log.filter((c) => /\/ui\/automations\/a1\/off$/.test(c.path)).pop();
  assert.ok(sent, "posted /automations/a1/off");
  await page.waitForSelector(".aui-page >> text=1 of 2 automations are on.");
  await page.click(".aui-page button[aria-label='Switch on Welcome WhatsApp on new lead']");
  await page.waitForSelector(".aui-page button[aria-label='Switch off Welcome WhatsApp on new lead']");
  assert.deepEqual(errors, []);
  await page.close();
});

// ---------------- v1.8
test("v1.8: the floating button drags anywhere and stays there; a drag never opens the agent; the header pill opens it too", async () => {
  const other = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await other.goto(base + "/other.html");
  await other.evaluate(() => localStorage.clear());
  await other.reload();
  // header pill sits before OUT and opens / closes the same slide-over
  assert.equal(await other.evaluate(() => document.querySelector("#hdr .aui-pill + #inout") !== null), true, "pill before OUT");
  await other.click(".aui-pill");
  await other.waitForSelector(".aui-slide iframe");
  await other.click(".aui-pill");
  await other.waitForSelector(".aui-slide", { state: "detached" });
  // drag the floating button to the top-left area
  const b = await other.locator(".aui-launcher").boundingBox();
  await other.mouse.move(b.x + 28, b.y + 28);
  await other.mouse.down();
  await other.mouse.move(300, 200, { steps: 8 });
  await other.mouse.up();
  await other.waitForTimeout(100);
  assert.equal(await other.locator(".aui-slide").count(), 0, "a drag does not open the agent");
  const moved = await other.locator(".aui-launcher").boundingBox();
  assert.ok(Math.abs(moved.x - 272) < 3 && Math.abs(moved.y - 172) < 3, "button followed the pointer: " + JSON.stringify(moved));
  // remembered across reloads
  await other.reload();
  const again = await other.locator(".aui-launcher").boundingBox();
  assert.ok(Math.abs(again.x - moved.x) < 2 && Math.abs(again.y - moved.y) < 2, "position remembered");
  // a plain click still opens it, on the button's side of the screen
  await other.waitForTimeout(800);
  await other.click(".aui-launcher");
  await other.waitForSelector(".aui-slide iframe");
  const slide = await other.locator(".aui-slide").boundingBox();
  assert.ok(slide.x < 100, "opens on the left when the button is on the left");
  await other.keyboard.press("Escape");
  // a window too small for the stored spot keeps the button on screen (the stored spot is not rewritten)
  await other.setViewportSize({ width: 250, height: 180 });
  await other.waitForTimeout(300);
  const small = await other.locator(".aui-launcher").boundingBox();
  assert.ok(small.x + small.width <= 250 && small.y + small.height <= 180, "kept on screen");
  await other.setViewportSize({ width: 1200, height: 800 });
  const back = await other.locator(".aui-launcher").boundingBox();
  assert.ok(Math.abs(back.x - moved.x) < 2, "the stored spot comes back");
  await other.evaluate(() => AtlasAgentUI.launcher().resetPosition());
  const home = await other.locator(".aui-launcher").boundingBox();
  assert.ok(home.x > 1100 && home.y > 700, "reset puts it back bottom-right");
  await other.evaluate(() => AtlasAgentUI.launcher().destroy());
  assert.equal(await other.locator(".aui-pill").count(), 0);
  await other.close();
});

test("v1.9: line icons, one row of tabs, the full name as the tagline, a slim pop-up header", async () => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
  await page.goto(base + "/");
  await page.waitForSelector(".aui-nav");
  assert.equal(await page.evaluate(() => window.AtlasAgentUI.version), "1.9.0");
  // every tab and every header button draws a line icon, never an emoji
  assert.equal(await page.locator(".aui-nav-item .aui-nav-icon svg").count(), await page.locator(".aui-nav-item").count());
  const navText = await page.locator(".aui-nav").innerText();
  assert.ok(!/\p{Extended_Pictographic}/u.test(navText), "no emoji in the tabs: " + navText);
  assert.ok(await page.locator(".aui-head [aria-label='New chat'] svg").count() === 1);
  // one row of tabs
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".aui-nav")).flexWrap), "nowrap");
  // the full name is the tagline
  assert.equal(await page.locator(".aui-head .aui-tagline").innerText(), "ATLAS Intelligent Lead Assistant");
  // pop-up: no second title bar, header is one slim row
  const other = await browser.newPage({ viewport: { width: 1300, height: 860 } });
  await other.goto(base + "/other.html"); await other.evaluate(() => localStorage.clear()); await other.reload();
  await other.click(".aui-launcher"); await other.waitForSelector(".aui-slide iframe");
  assert.equal(await other.locator(".aui-slide-head strong").count(), 0, "no duplicate name bar");
  const frame = other.frameLocator(".aui-slide iframe");
  await frame.locator(".aui-head .aui-tagline").waitFor();
  assert.equal(await frame.locator(".aui-head .aui-tagline").innerText(), "ATLAS Intelligent Lead Assistant");
  const hh = await frame.locator(".aui-head").boundingBox();
  assert.ok(hh.height < 64, "slim pop-up header: " + hh.height);
  await page.close(); await other.close();
});
