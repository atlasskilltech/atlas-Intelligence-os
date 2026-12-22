// Reference implementation of the atlas-agent-ui contract (docs/AGENT_UI_KIT.md), in memory.
// Used by the kit's e2e test and as the shape reference for portal adapters.
//   node tools/agent-ui-demo/mock-server.mjs [port]   → http://127.0.0.1:<port>/
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "../../public/agent-ui");
const avatar = path.resolve(here, "../../public/agents/aila.svg");

export function createState() {
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const proposal = (id, extra = {}) => ({
    id, title: "Reassign 12 untouched leads", summary: "Leads not opened for 24 h, moved to counsellors with capacity.",
    status: "proposed", category: "assign", audience: "internal", count: 12, reversible: true, agentOriginated: true, origin: "mission",
    requestedBy: { name: "AILA", email: "" }, createdAt: iso(now - 3600_000), expiresAt: iso(now + 6 * 86400_000),
    evidence: "142 leads not opened for 24 h; Neha has 3 open, Priya 41.",
    preview: { lines: ["Kanishka, Kavya +10"], changes: [{ record: "Lead Kanishka", field: "Owner", from: "Priya", to: "Neha" }] },
    url: "/leads/untouched", canDecide: true, ...extra,
  });
  return {
    prefs: { mode: "agent", act: "ask", replyLang: "auto", speechLang: "en-IN", rate: 1 },
    usage: { questions: { used: 3, limit: 200 }, changes: { used: 0, limit: 50 } },
    chats: [
      { id: "c1", title: "Create a CRM support ticket", kind: "agent", at: iso(now - 86400_000), count: 2, pinned: false, messages: [{ role: "user", text: "Filter not working", at: iso(now - 86400_000) }, { role: "agent", answer: { text: "I raised **ticket #41** for you." } }] },
      { id: "c2", title: "Funnel this week", kind: "chat", at: iso(now - 2 * 86400_000), count: 2, pinned: true, messages: [{ role: "user", text: "Funnel?" }, { role: "agent", answer: { text: "Here it is." } }] },
    ],
    othersChats: [{ id: "o1", title: "Komal's follow-ups", kind: "agent", at: iso(now - 5000_000), count: 4, user: { id: "u9", name: "Komal" }, messages: [{ role: "user", text: "Show my follow-ups" }, { role: "agent", answer: { text: "You have 6." } }] }],
    waiting: [proposal("p1"), proposal("p2", { title: "Email 40 applicants about missing documents", category: "message", audience: "external", count: 40, reversible: false })],
    decided: [proposal("p0", { title: "Add note to Lead Ravi", category: "note", count: 1, status: "done", decision: { decision: "approve", note: "" } })],
    inbox: [{ id: "i1", title: "Daily analysis — 21 Dec", text: "**3 things** need attention:\n- 14776 leads unopened\n- Zollege down 73%", at: iso(now - 7200_000), read: false }],
    missions: [{ id: "m1", name: "AILA hourly watcher", prompt: "Watch for problems", schedule: "hourly", scheduleText: "Every hour at :20 · alerts only", on: false, mayPrepare: false, nextAt: null, lastRun: { at: iso(now - 3600_000), status: "ok", summary: "All clear." }, canEdit: true }],
    templates: [{ id: "t1", name: "Untouched leads by counsellor", text: "Every morning at 9" }],
    automations: { active: 29, total: 32, items: [{ id: "a1", name: "Welcome WhatsApp on new lead", on: true, trigger: "New lead", canToggle: true }, { id: "a2", name: "Portal sync (read only)", on: true, trigger: "Every 15 minutes" }], advice: [{ title: "Follow up leads idle 3 days", text: "1,240 leads would qualify", prompt: "Draft a workflow to follow up leads idle 3 days" }] },
    activity: [{ id: "x1", title: "Ran AILA daily analysis", status: "done", at: iso(now - 4000_000) }, { id: "x2", title: "Send WhatsApp to 12 leads", status: "failed", at: iso(now - 9000_000) }],
    memory: { me: [{ id: "k1", text: "I handle the Mumbai region." }], org: [{ id: "k2", text: "Never message leads after 9 pm." }], data: { asOf: iso(now - 3 * 3600_000), canRebuild: true } },
    noticed: [
      { id: "n1", severity: "high", title: 'Source "Zollege" dropped 73%', text: "1156 leads in 30 days vs 4284 before.", ask: "Why did Zollege drop?", fix: false },
      { id: "n2", severity: "medium", title: "14776 leads not opened for over 24 hours", text: "First response is the biggest conversion lever.", ask: "Which counsellors have unopened leads?", fix: true },
    ],
    log: [],
    bootExtra: {},
    seq: 10,
    asOf: iso(now - 3 * 3600_000),
    proposalFor: proposal,
  };
}

// 0.1 s of silence, for /voice/speak.
const SILENT_WAV = (() => {
  const n = 800, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  return b;
})();

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}

export function createServer(state = createState()) {
  const S = state;
  const boot = () => ({
    agent: { name: "AILA", meaning: "ATLAS Intelligent Lead Assistant", tagline: "Your Intelligent Companion at ATLAS", portal: "ATLAS CRM", color: "#16a34a", avatar: "/avatar.svg" },
    user: { name: "Prasun Pakhira", firstName: "Prasun", role: "Admin", isAdmin: true },
    status: { state: "ready", note: "" },
    usage: S.usage,
    modes: { ...S.prefs, canDo: true, languages: [{ code: "auto", label: "Auto (like me)" }, { code: "en", label: "English" }, { code: "hi", label: "हिन्दी" }] },
    links: { settings: "/settings", connect: "/connect" },
    features: { inbox: true, automations: true, report: true, allUsers: true, rebuildMemory: true, orgMemory: true },
    cards: [{ icon: "📊", title: "Every report, one question", text: "Leads, funnels, calling, follow-ups…", prompt: "Show today's lead funnel" }, { icon: "⚡", title: "I act — and work on my own", text: "Email leads, change stages, re-assign…", prompt: "Reassign untouched leads" }],
    starters: ["Which leads are untouched for 24 h?", "Show my follow-ups for today"],
    catalogue: [{ name: "Search leads", kind: "look", text: "Find leads by any field" }, { name: "Move leads to a stage", kind: "change", text: "Changes the Lead Stage" }],
    limits: { maxChars: 4000, maxFiles: 5, accept: ".xlsx,.csv,.pdf,image/*" },
    retentionDays: 90,
    ...S.bootExtra,
  });
  const find = (id) => S.waiting.find((p) => p.id === id);
  const settle = (p, status, note) => {
    S.waiting = S.waiting.filter((x) => x.id !== p.id);
    const done = { ...p, status, decision: { decision: status === "done" ? "approve" : "reject", note: note || "" } };
    S.decided.unshift(done);
    S.activity.unshift({ id: `x${++S.seq}`, title: p.title, status: status === "done" ? "done" : "declined", at: new Date().toISOString() });
    return done;
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    let raw = "";
    for await (const c of req) raw += c;
    let body = {};
    if (raw && /json/.test(req.headers["content-type"] || "")) body = JSON.parse(raw);
    else if (raw && /multipart/.test(req.headers["content-type"] || "")) {
      const m = /name="message"\r\n\r\n([\s\S]*?)\r\n--/.exec(raw);
      body = { message: m ? m[1] : "", files: (raw.match(/filename="([^"]+)"/g) || []).map((s) => s.slice(10, -1)) };
    }
    S.log.push({ method: req.method, path: p, query: Object.fromEntries(url.searchParams), body, csrf: req.headers["x-csrf-token"] || null, xrw: req.headers["x-requested-with"] || null });

    // static
    // The agent page and each section's own address (features.pages).
    if (p === "/" || /^\/(waiting|inbox|missions|workflows|automations|activity|history|memory|noticed|capabilities)\/?$/.test(p)) return send(res, 200, await readFile(path.join(here, "index.html"), "utf8"), "text/html; charset=utf-8");
    if (p === "/other.html") return send(res, 200, await readFile(path.join(here, "other.html"), "utf8"), "text/html; charset=utf-8");
    if (p === "/portal.html") return send(res, 200, await readFile(path.join(here, "portal.html"), "utf8"), "text/html; charset=utf-8");
    if (p === "/agent-ui/atlas-agent-ui.js") return send(res, 200, await readFile(path.join(kitDir, "atlas-agent-ui.js"), "utf8"), "text/javascript");
    if (p === "/agent-ui/atlas-agent-ui.css") return send(res, 200, await readFile(path.join(kitDir, "atlas-agent-ui.css"), "utf8"), "text/css");
    if (p === "/avatar.svg") return send(res, 200, await readFile(avatar, "utf8").catch(() => "<svg xmlns='http://www.w3.org/2000/svg'/>"), "image/svg+xml");
    if (!p.startsWith("/ui/")) return send(res, 404, { error: "Not found." });
    const r = p.slice(3); // "/boot" etc.
    const M = req.method;
    let m;

    if (r === "/boot") return send(res, 200, boot());
    if (r === "/status") return send(res, 200, { status: { state: "ready" }, usage: S.usage });
    if (r === "/prefs" && M === "PUT") {
      if (body.act === "do" && S.denyDo) return send(res, 403, { error: "Your role can't use Just do it." });
      Object.assign(S.prefs, body);
      return send(res, 200, { modes: S.prefs });
    }
    if (r === "/ask" && M === "POST") {
      S.usage.questions.used += 1;
      const q = String(body.message || "");
      let chat = S.chats.find((c) => c.id === body.chatId);
      if (!chat) { chat = { id: `c${++S.seq}`, title: q.slice(0, 40), kind: body.mode === "chat" ? "chat" : "agent", at: new Date().toISOString(), count: 0, messages: [] }; S.chats.unshift(chat); }
      const answer = /untouched/i.test(q)
        ? { text: "**12 leads** are untouched for 24 h.\n- 8 with Priya\n- 4 with Rahul\n\n[Open in CRM](/leads?untouched=1)", tables: [{ title: "Untouched leads", columns: ["Lead", "Owner"], rows: [["Kanishka", "Priya"], ["Kavya", "Rahul"]] }], chips: ["Reassign them"] }
        : body.mode === "chat" && /reassign|move|email/i.test(q)
          ? { text: "That changes data, so it needs Agent mode.", switchToAgent: true }
          : { text: `You asked: ${q}${body.files && body.files.length ? `\n\nI read ${body.files.length} file(s): ${body.files.join(", ")}` : ""}`, links: [{ label: "Lead Manager", url: "/leads", status: "Open" }] };
      const proposals = body.mode === "agent" && /reassign/i.test(q) ? [S.proposalFor(`p${++S.seq}`, { agentOriginated: false, origin: "chat", requestedBy: { name: "Prasun Pakhira" } })]
        : body.mode === "agent" && /DRAFT workflow/.test(q) ? [S.proposalFor(`p${++S.seq}`, { title: "Draft workflow: " + q.split("Description: ").pop().slice(0, 60), category: "workflow", count: 1, agentOriginated: false, origin: "chat", requestedBy: { name: "Prasun Pakhira" } })] : [];
      proposals.forEach((x) => S.waiting.unshift(x));
      chat.messages.push({ role: "user", text: q }, { role: "agent", answer, proposals });
      chat.count = chat.messages.length;
      return send(res, 200, { chatId: chat.id, title: chat.title, answer, proposals, usage: S.usage });
    }
    if ((m = /^\/proposals\/([^/]+)\/(confirm|cancel)$/.exec(r)) && M === "POST") {
      const x = find(decodeURIComponent(m[1]));
      if (!x) return send(res, 409, { error: "That change is no longer waiting." });
      const done = settle(x, m[2] === "confirm" ? "done" : "cancelled", body.note);
      return send(res, 200, { proposal: done, result: m[2] === "confirm" ? { status: "done", summary: `${x.title} — done.` } : null });
    }
    if (r === "/feedback" && M === "POST") return send(res, 200, { ok: true });

    if (r === "/history" && M === "GET") {
      const scope = url.searchParams.get("scope"), kind = url.searchParams.get("kind"), q = (url.searchParams.get("q") || "").toLowerCase();
      let items = scope === "all" ? [...S.chats, ...S.othersChats] : S.chats;
      if (kind && kind !== "all") items = items.filter((c) => c.kind === kind);
      if (q) items = items.filter((c) => c.title.toLowerCase().includes(q));
      items = [...items].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || String(b.at).localeCompare(String(a.at)));
      return send(res, 200, { items: items.map(({ messages, ...c }) => c), users: scope === "all" ? [{ id: "u9", name: "Komal" }] : undefined });
    }
    if ((m = /^\/history\/([^/]+)$/.exec(r))) {
      const id = decodeURIComponent(m[1]);
      const mine = S.chats.find((c) => c.id === id), other = S.othersChats.find((c) => c.id === id);
      const c = mine || other;
      if (!c) return send(res, 404, { error: "No such chat." });
      if (M === "GET") return send(res, 200, { ...c, readOnly: !mine });
      if (!mine) return send(res, 403, { error: "Not your chat." });
      if (M === "PATCH") { Object.assign(mine, body.title ? { title: body.title } : {}, "pinned" in body ? { pinned: !!body.pinned } : {}); return send(res, 200, { ok: true }); }
      if (M === "DELETE") { S.chats = S.chats.filter((x) => x.id !== id); return send(res, 200, { ok: true }); }
    }
    if (r === "/waiting" && M === "GET") {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const list = url.searchParams.get("status") === "decided" ? S.decided : S.waiting;
      return send(res, 200, { items: list.filter((x) => !q || x.title.toLowerCase().includes(q)) });
    }
    if ((m = /^\/waiting\/([^/]+)\/(approve|reject)$/.exec(r)) && M === "POST") {
      const x = find(decodeURIComponent(m[1]));
      if (!x) return send(res, 409, { error: "That change is no longer waiting." });
      const done = settle(x, m[2] === "approve" ? "done" : "cancelled", body.note);
      return send(res, 200, { proposal: done, result: m[2] === "approve" ? { status: "done", summary: `${x.title} — done.` } : null });
    }
    if (r === "/inbox" && M === "GET") {
      const st = url.searchParams.get("status");
      const items = st === "done" ? S.inbox.filter((i) => i.read) : st === "all" ? S.inbox : S.inbox.filter((i) => !i.read);
      return send(res, 200, { items, unread: S.inbox.filter((i) => !i.read).length });
    }
    if ((m = /^\/inbox\/([^/]+)\/read$/.exec(r)) && M === "POST") { const i = S.inbox.find((x) => x.id === m[1]); if (i) i.read = true; return send(res, 200, { ok: true }); }
    if (r === "/missions" && M === "GET") return send(res, 200, { items: S.missions, templates: S.templates, canCreate: S.missionsCanCreate !== false });
    if (r === "/missions" && M === "POST") {
      const t = body.templateId ? S.templates.find((x) => x.id === body.templateId) : null;
      const mission = { id: `m${++S.seq}`, name: t ? t.name : body.name, prompt: t ? t.text : body.prompt, schedule: body.schedule || "daily 09:00", scheduleText: body.schedule || "Every day at 09:00", on: true, mayPrepare: !!body.mayPrepare, nextAt: null, lastRun: null, canEdit: true };
      S.missions.push(mission);
      return send(res, 200, { mission });
    }
    if ((m = /^\/missions\/([^/]+)(?:\/(run|on|off))?$/.exec(r))) {
      const mi = S.missions.find((x) => x.id === m[1]);
      if (!mi) return send(res, 404, { error: "No such mission." });
      if (m[2] === "run") { mi.lastRun = { at: new Date().toISOString(), status: "ok", summary: "Ran: all clear." }; return send(res, 200, { mission: mi, result: { summary: `“${mi.name}” ran: all clear.` } }); }
      if (m[2] === "on" || m[2] === "off") { mi.on = m[2] === "on"; return send(res, 200, { mission: mi }); }
      if (M === "PATCH") { Object.assign(mi, body); return send(res, 200, { mission: mi }); }
      if (M === "DELETE") { S.missions = S.missions.filter((x) => x !== mi); return send(res, 200, { ok: true }); }
    }
    if ((m = /^\/automations\/([^/]+)\/(on|off)$/.exec(r)) && M === "POST") {
      const it = (S.automations.items || []).find((x) => x.id === decodeURIComponent(m[1]));
      if (!it) return send(res, 404, { error: "No such workflow." });
      if (!it.canToggle) return send(res, 403, { error: "You can't switch this one here." });
      it.on = m[2] === "on"; S.automations.active = S.automations.items.filter((x) => x.on).length;
      return send(res, 200, { item: it });
    }
    if (r === "/automations") return send(res, 200, S.automations);
    if (r === "/activity") {
      const items = S.activity;
      const tiles = { done: items.filter((a) => a.status === "done").length, waiting: S.waiting.length, failed: items.filter((a) => a.status === "failed").length, declined: items.filter((a) => a.status === "declined").length };
      return send(res, 200, { tiles, items, canSeeAll: true });
    }
    if (r === "/memory" && M === "GET") return send(res, 200, S.memory);
    if (r === "/memory" && M === "POST") { S.memory[body.scope === "org" ? "org" : "me"].push({ id: `k${++S.seq}`, text: body.text }); return send(res, 200, { ok: true }); }
    if (r === "/memory/rebuild" && M === "POST") return send(res, 200, { ok: true });
    if ((m = /^\/memory\/([^/]+)$/.exec(r)) && M === "DELETE") { S.memory.me = S.memory.me.filter((x) => x.id !== m[1]); S.memory.org = S.memory.org.filter((x) => x.id !== m[1]); return send(res, 200, { ok: true }); }
    if (r === "/noticed") { if (url.searchParams.get("refresh") === "1") S.asOf = new Date().toISOString(); return send(res, 200, { asOf: S.asOf, items: S.noticed }); }
    if ((m = /^\/noticed\/([^/]+)\/fix$/.exec(r)) && M === "POST") {
      const n = S.noticed.find((x) => x.id === m[1]);
      if (!n || !n.fix) return send(res, 404, { error: "No fix for that." });
      const pr = S.proposalFor(`p${++S.seq}`, { title: "Remind counsellors with unopened leads", category: "reminder", count: 9, evidence: n.title });
      S.waiting.unshift(pr);
      if (n.multi) {
        const p2 = S.proposalFor(`p${++S.seq}`, { title: "Assign 3 unowned leads", category: "assign", count: 3, evidence: n.title });
        S.waiting.unshift(p2);
        return send(res, 200, { proposals: [pr, p2] });
      }
      return send(res, 200, { proposal: pr });
    }
    if (r === "/voice/transcribe" && M === "POST") return send(res, 200, { text: "Show my follow-ups for today" });
    if (r === "/voice/speak" && M === "POST") return send(res, 200, SILENT_WAV, "audio/wav");
    if ((m = /^\/transcript\/([^/]+)$/.exec(r))) return send(res, 200, "Transcript", "text/plain");
    return send(res, 404, { error: "Not found." });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || 4321);
  createServer().listen(port, "127.0.0.1", () => console.log(`agent-ui demo on http://127.0.0.1:${port}/`));
}
