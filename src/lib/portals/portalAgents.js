/**
 * ATLAS portal agents — the ONE registry of the in-portal AI agents that
 * connect to IntelligenceOS as two-way projects (Agent API §2a/§2b/§2c).
 *
 * Read by:
 *   - the Connect form presets       (src/components/connectors/ProjectsSection.js)
 *   - the project card / agents list (persona name, ProjectAgents.js)
 *   - the planner and the assistant  (which ask/brain action belongs to which portal)
 *   - describeProjects()             (each connected project is labelled with its agent)
 *
 * Plain data, no server-only imports: the client components import it too.
 *
 * `meaning` is what each agent's name stands for (operator-approved, Nov 2026).
 *
 * Adding a portal is one entry here. A connected project is matched to its
 * entry by the manifest actions it exposes (`<agent>_brain` / `ask_<agent>`),
 * falling back to the project name, so a renamed project still finds its agent.
 */

// Portal hosts can be overridden at build time (NEXT_PUBLIC_* — the Connect
// form runs in the browser, so Next inlines these literal references).
// LearnX, Admissions and International default to their own hosts.
const ENV_HOSTS = {
  learnx: process.env.NEXT_PUBLIC_ATLAS_LEARNX_AGENT_URL,
  admissions: process.env.NEXT_PUBLIC_ATLAS_ADMISSIONS_AGENT_URL,
  international: process.env.NEXT_PUBLIC_ATLAS_INTERNATIONAL_AGENT_URL,
  procurement: process.env.NEXT_PUBLIC_ATLAS_PROCUREMENT_AGENT_URL,
  web_insight: process.env.NEXT_PUBLIC_ATLAS_WEB_INSIGHT_AGENT_URL,
  research: process.env.NEXT_PUBLIC_ATLAS_RESEARCH_AGENT_URL,
  techtrack: process.env.NEXT_PUBLIC_ATLAS_TECHTRACK_AGENT_URL,
};

/** IntelligenceOS's own super agent, which works across every portal agent below. */
export const SUPER_AGENT = Object.freeze({
  name: "NEXUS",
  meaning: "Networked Executive for Unified Systems",
  role: "Super Agent · IntelligenceOS",
  color: "#4f46e5",
  avatar: "/agents/nexus.svg",
});

/** Avatar file of a persona (public/agents/<name>.svg — approved art, never redrawn). */
export const avatarPath = (persona) => `/agents/${String(persona || "").toLowerCase()}.svg`;

export const PORTAL_AGENTS = [
  {
    id: "crm",
    portal: "ATLAS CRM",
    persona: "AILA",
    meaning: "ATLAS Intelligent Lead Assistant",
    focus: "admissions leads, counsellors, follow-ups, applications, payments and campaigns",
    askAction: "ask_aila",
    brainAction: "aila_brain",
    memoryAction: "aila_memory",
    activityAction: "aila_activity",
    role: "Lead Assistant · CRM",
    color: "#059669",
    avatar: "/agents/aila.svg",
    nameMatch: /\bcrm\b/i,
    preset: {
      baseUrl: "https://uat-crm.atlasskilltech.app/api/intos/v1",
      keyHint: "CRM → Settings → IntelligenceOS Connector → Generate API key.",
      delegated: false,
    },
  },
  {
    id: "career_services",
    portal: "ATLAS Career Services",
    persona: "KAIRO",
    meaning: "Knowledge & AI for Internships, Recruitment & Opportunities",
    focus: "placements, internships, recruiters, drives, student applications and offers",
    askAction: "ask_kairo",
    brainAction: "kairo_brain",
    memoryAction: "kairo_memory",
    activityAction: "kairo_activity",
    role: "Placements · Career Services",
    color: "#d97706",
    avatar: "/agents/kairo.svg",
    // "Corporate Hustle" is the Career Services portal's own brand name.
    nameMatch: /career\s*(services|connect)|corporate\s*hustle|placements?\b/i,
    hostMatch: /career|corporate|hustle|placement/i,
    preset: {
      baseUrl: "https://uat-careerconnect.atlasskilltech.app/api/intos/v1",
      keyHint: "Career Services → Admin → Settings → IntelligenceOS Connector → Generate API key.",
      delegated: false,
    },
  },
  {
    id: "international",
    portal: "ATLAS International",
    persona: "VOYA",
    meaning: "Virtual Overseas & Year-Abroad Assistant",
    focus: "international applicants, partner universities, exchange and visa progress",
    askAction: "ask_voya",
    brainAction: "voya_brain",
    memoryAction: "voya_memory",
    activityAction: "voya_activity",
    role: "Global Mobility · International",
    color: "#0284c7",
    avatar: "/agents/voya.svg",
    // The International portal runs on the "progression" host.
    nameMatch: /international|progression|global\s*mobility|overseas/i,
    hostMatch: /international|progression/i,
    // Acts as the signed-in user so VOYA keeps each person's RBAC scope in the portal.
    preset: {
      baseUrl: ENV_HOSTS.international || "https://progression.atlasskilltech.app/api/intos/v1",
      keyHint: "International portal → Settings & RBAC → VOYA → Connect VOYA to ATLAS IntelligenceOS → Create key.",
      delegated: true,
    },
  },
  {
    id: "dashboard",
    portal: "ATLAS Dashboard",
    persona: "NOVA",
    meaning: "Navigating Operations, Visibility & Academics",
    focus: "timetable, exams and invigilation, attendance, rooms, student events, tickets and admissions figures",
    askAction: "ask_nova",
    brainAction: "nova_brain",
    memoryAction: "nova_memory",
    activityAction: "nova_activity",
    role: "Insights · Dashboard",
    color: "#7e22ce",
    avatar: "/agents/nova.svg",
    nameMatch: /\bdashboard\b/i,
    preset: {
      baseUrl: "https://uat-dashboard.atlasskilltech.app/agent-api",
      keyHint: "ATLAS Dashboard → Access Management → IntelligenceOS Keys → + New key (keep “Acts as the signed-in user” ticked).",
      delegated: true,
    },
  },
  {
    id: "hrms",
    portal: "ATLAS HRMS",
    persona: "MIRA",
    meaning: "My Intelligent Resource Assistant",
    focus: "employees, attendance and irregularities, leave balances and pending approvals",
    askAction: "ask_mira",
    brainAction: "mira_brain",
    memoryAction: "mira_memory",
    activityAction: "mira_activity",
    role: "People Partner · HRMS",
    color: "#db2777",
    avatar: "/agents/mira.svg",
    nameMatch: /\b(hrms|hr)\b/i,
    preset: {
      baseUrl: "https://uat-hr.atlasskilltech.app/agent-api",
      keyHint: "ATLAS HRMS → Admin → IntelligenceOS Connector → Generate API key.",
      delegated: true,
    },
  },
  {
    id: "learnx",
    portal: "ATLAS LearnX",
    persona: "SAGE",
    meaning: "Smart Academic Guide for Education",
    focus: "courses, assignments and the grading queue, learner progress and at-risk students",
    askAction: "ask_sage",
    brainAction: "sage_brain",
    memoryAction: "sage_memory",
    activityAction: "sage_activity",
    role: "Learning Guide · LearnX",
    color: "#0f766e",
    avatar: "/agents/sage.svg",
    nameMatch: /learn\s*x/i,
    preset: {
      baseUrl: ENV_HOSTS.learnx || "https://uat-learnx.atlasskilltech.app/agent-api",
      hostPlaceholder: false,
      keyHint: "ATLAS LearnX → Admin → IntelligenceOS Connector → Generate API key.",
      delegated: true,
    },
  },
  {
    id: "admissions",
    portal: "ATLAS Admissions",
    persona: "ARYA",
    meaning: "Admissions Response & Yield Assistant",
    focus: "applications, documents and verification backlog, chatbot leads and the admissions pipeline",
    askAction: "ask_arya",
    brainAction: "arya_brain",
    memoryAction: "arya_memory",
    activityAction: "arya_activity",
    role: "Admissions Guide · Admissions",
    color: "#ea580c",
    avatar: "/agents/arya.svg",
    nameMatch: /admissions?\b/i,
    preset: {
      baseUrl: ENV_HOSTS.admissions || "https://uat-admissions.atlasskilltech.app/agent-api",
      hostPlaceholder: false,
      keyHint: "ATLAS Admissions → Admin → IntelligenceOS Connector → Generate API key.",
      delegated: true,
    },
  },
  {
    id: "procurement",
    portal: "ATLAS Procurement",
    persona: "ORIN",
    meaning: "Orders, Requisitions & Inventory Navigator",
    focus: "purchase requests and approvals, canvassing and quotes, purchase orders, goods receipts, vendors, inventory and spend",
    askAction: "ask_orin",
    brainAction: "orin_brain",
    memoryAction: "orin_memory",
    activityAction: "orin_activity",
    role: "Purchasing · Procurement",
    color: "#1d4ed8",
    avatar: "/agents/orin.svg",
    nameMatch: /procurement|purchas/i,
    preset: {
      baseUrl: ENV_HOSTS.procurement || "https://procurement.atlasskilltech.app/agent-api",
      keyHint: "ATLAS Procurement → Settings → IntelligenceOS keys → New key (tick “agents” to let NEXUS run ORIN's automations).",
      delegated: true,
    },
  },
  {
    id: "web_insight",
    portal: "ATLAS Web Insight",
    persona: "IRIS",
    meaning: "Insight, Reporting & Intelligence Scout",
    focus: "website SEO and analytics, page audits, technical issues, servers and SSL, competitors, team tasks, reports and invoices",
    askAction: "ask_iris",
    brainAction: "iris_brain",
    memoryAction: "iris_memory",
    activityAction: "iris_activity",
    role: "Web Analyst · Web Insight",
    color: "#0891b2",
    avatar: "/agents/iris.svg",
    nameMatch: /web\s*insight/i,
    preset: {
      baseUrl: ENV_HOSTS.web_insight || "https://webinsight.atlasskilltech.app/api/agent-api",
      keyHint: "ATLAS Web Insight → Settings → Agent API → Generate key.",
      delegated: true,
    },
  },
  {
    id: "research",
    portal: "ATLAS Research Publication",
    persona: "LYRA",
    meaning: "Literature & Your Research Assistant",
    focus: "paper submissions, desk and peer reviews, editorial decisions, revisions, publications, volumes and research achievements",
    askAction: "ask_lyra",
    brainAction: "lyra_brain",
    memoryAction: "lyra_memory",
    activityAction: "lyra_activity",
    role: "Research Guide · Research Publication",
    color: "#be123c",
    avatar: "/agents/lyra.svg",
    nameMatch: /research|publication/i,
    preset: {
      baseUrl: ENV_HOSTS.research || "https://research.atlasskilltech.app/agent-api",
      keyHint: "ATLAS Research → admin sidebar → IntelligenceOS keys → Create key.",
      delegated: true,
    },
  },
  {
    id: "techtrack",
    portal: "ATLAS TechTrack",
    persona: "TARA",
    meaning: "Technology Assistant for Requests & Actions",
    focus: "Software Development & IT work items and tickets, releases, team workload and KPIs, and the support tickets synced from the other portals",
    askAction: "ask_tara",
    brainAction: "tara_brain",
    memoryAction: "tara_memory",
    activityAction: "tara_activity",
    role: "Tech Desk · TechTrack",
    color: "#334155",
    avatar: "/agents/tara.svg",
    nameMatch: /tech\s*(track|flow)/i,
    hostMatch: /techtrack|techflow/i,
    // Acts as the signed-in user: TARA works with each person's own TechTrack role.
    preset: {
      baseUrl: ENV_HOSTS.techtrack || "https://techtrack.atlasskilltech.app/agent-api",
      keyHint: "ATLAS TechTrack → Manage → IntelligenceOS → Create key (tick Read and Ask TARA). Super Admins only.",
      delegated: true,
    },
  },
];

const BY_ACTION = new Map();
for (const p of PORTAL_AGENTS) {
  BY_ACTION.set(p.askAction, p);
  BY_ACTION.set(p.brainAction, p);
  BY_ACTION.set(p.memoryAction, p);
  BY_ACTION.set(p.activityAction, p);
}

// A preset's URL origin → its agent. Lets an existing connection made from a
// preset be recognised by its host even when the admin renamed the plugin and
// the portal does not (yet) advertise the branded `<agent>_*` action ids.
const BY_PRESET_ORIGIN = new Map();
for (const p of PORTAL_AGENTS) {
  if (!p.preset?.baseUrl) continue;
  try {
    BY_PRESET_ORIGIN.set(new URL(p.preset.baseUrl).origin, p);
  } catch {
    /* a malformed preset URL just isn't indexed by host */
  }
}

/** True when `id` names one of the known portal agents. */
export const isPortalAgentId = (id) => typeof id === "string" && PORTAL_AGENTS.some((p) => p.id === id);

/** Connect-form presets, in display order (only portals with a known or placeholder URL). */
export function portalPresets() {
  return PORTAL_AGENTS.filter((p) => p.preset).map((p) => ({
    id: p.id,
    // Stable identifier the Connect form stores on the connection so the agent is
    // recognised regardless of what the plugin is later named.
    portalAgentId: p.id,
    label: p.portal,
    name: p.portal,
    persona: p.persona,
    baseUrl: p.preset.baseUrl,
    keyHint: p.preset.keyHint,
    delegated: !!p.preset.delegated,
    hostPlaceholder: !!p.preset.hostPlaceholder,
  }));
}

/** The portal agent whose branded action this is (ask_/brain/memory/activity), or null. */
export const portalAgentByAction = (actionId) => BY_ACTION.get(actionId) || null;

export const getPortalAgent = (id) => PORTAL_AGENTS.find((p) => p.id === id) || null;

/**
 * The portal agent behind a connected project, or null. Resolved in order of
 * reliability so recognition never depends on a free-text plugin name alone:
 *   1. `portalAgentId` — the stable id stored when the plugin was connected.
 *   2. a branded manifest action id (`ask_<agent>` / `<agent>_brain` / …).
 *   3. the connection's URL host matching a known portal preset.
 *   4. the project name (last resort — an admin can rename a plugin).
 * Accepts a stored project, a public project, or { name, actions } / { portalAgentId, baseUrl }.
 */
export function portalAgentFor(project) {
  if (!project) return null;

  // 1. Explicit, stable identifier chosen at connect time (preferred).
  if (project.portalAgentId) {
    const byId = getPortalAgent(project.portalAgentId);
    if (byId) return byId;
  }

  // 2. Branded manifest action ids (stable; defined by the portal).
  const actions = project.manifest?.actions || project.actions || [];
  for (const a of actions) {
    const hit = BY_ACTION.get(a?.id);
    if (hit) return hit;
  }

  // 3. The connection's host matches a known portal preset. Recognises existing
  //    preset connections that predate the stored id, with no reconnect needed.
  const baseUrl = project.baseUrl || project.manifest?.project?.baseUrl;
  if (baseUrl) {
    try {
      const byOrigin = BY_PRESET_ORIGIN.get(new URL(baseUrl).origin);
      if (byOrigin) return byOrigin;
    } catch {
      /* not a URL — fall through to the name */
    }
  }

  // 3b. The host names its portal (e.g. a production "careerconnect" or
  //     "progression" host whose origin differs from the preset's).
  if (baseUrl) {
    try {
      const host = new URL(baseUrl).hostname;
      const byHost = PORTAL_AGENTS.find((p) => p.hostMatch && p.hostMatch.test(host));
      if (byHost) return byHost;
    } catch {
      /* not a URL */
    }
  }

  // 4. Fallback: the project name. Longest-specific first, so
  //    "ATLAS Dashboard admissions" is the Dashboard, not Admissions.
  const name = String(project.name || project.manifest?.project?.name || "");
  if (!name) return null;
  const order = ["dashboard", "techtrack", "career_services", "international", "learnx", "hrms", "crm", "procurement", "web_insight", "research", "admissions"];
  for (const id of order) {
    const p = getPortalAgent(id);
    if (p.nameMatch.test(name)) return p;
  }
  return null;
}

/** One line for prompts: `ATLAS CRM → AILA (ask_aila, aila_brain)` … */
export function portalAgentsSummary() {
  return PORTAL_AGENTS.map((p) => `${p.portal} → ${p.persona} (ask: ${p.askAction}, brain: ${p.brainAction}, memory: ${p.memoryAction}; covers ${p.focus})`).join("\n");
}

/** Short tag appended to a connected project's line in tool descriptions. */
export function portalAgentTag(project) {
  const p = portalAgentFor(project);
  if (!p) return "";
  const ids = new Set((project.manifest?.actions || project.actions || []).map((a) => a?.id));
  const parts = [`portal agent ${p.persona}`];
  if (ids.has(p.askAction)) parts.push(`ask via "${p.askAction}"`);
  if (ids.has(p.brainAction)) parts.push(`brain "${p.brainAction}"`);
  if (ids.has(p.memoryAction)) parts.push(`memory "${p.memoryAction}"`);
  if (ids.has(p.activityAction)) parts.push(`activity "${p.activityAction}"`);
  return ` [${parts.join(", ")}]`;
}

/**
 * How a chat message names a portal: its agent's name (AILA, MIRA…) or its
 * portal's name. Stricter than `nameMatch` (which reads PLUGIN names) for the
 * words people also use in ordinary sentences — "research this", "my
 * dashboard", "HR" — so a passing word does not pull a portal into the chat.
 */
const MENTION = {
  crm: /\bcrm\b/i,
  career_services: /career\s*(services?|connect)|corporate\s*hustle|placement\s*(portal|cell)/i,
  international: /atlas\s*international|international\s*(portal|office)|progression\s*portal|global\s*mobility/i,
  dashboard: /atlas\s*dashboard|dashboard\s*portal/i,
  hrms: /\bhrms\b|\bhr\s*(portal|system)\b/i,
  learnx: /learn\s*x\b/i,
  admissions: /atlas\s*admissions?|admissions?\s*portal/i,
  procurement: /\bprocurement\b/i,
  web_insight: /web\s*insights?\b/i,
  research: /research\s*(publication|portal)|publication\s*portal/i,
  techtrack: /tech\s*track\b/i,
};

// Agent names that are also everyday words or common first names ("sage
// advice", a student called Arya) count only when written as a name: AILA-style
// capitals or Title case. The rest match in any case ("aila se pucho").
const COMMON_WORD_PERSONAS = new Set(["NOVA", "SAGE", "IRIS", "LYRA", "MIRA", "ARYA", "TARA"]);
function personaPattern(persona) {
  const up = String(persona).toUpperCase();
  if (!COMMON_WORD_PERSONAS.has(up)) return new RegExp(`\\b${up}\\b`, "i");
  const title = up[0] + up.slice(1).toLowerCase();
  return new RegExp(`\\b(?:${up}|${title})\\b`);
}

/**
 * The portal agents a piece of text talks about, in the order they appear.
 * Matches the agent's name as a whole word (AILA, KAIRO…) or the portal's
 * name. Pure; used by the chat (server and browser) to connect the right
 * plugin automatically.
 */
export function mentionedPortalAgents(text) {
  const t = String(text || "").slice(0, 20_000);
  if (!t.trim()) return [];
  const hits = [];
  for (const p of PORTAL_AGENTS) {
    const byName = personaPattern(p.persona).exec(t);
    const byPortal = (MENTION[p.id] || p.nameMatch).exec(t);
    const at = Math.min(byName ? byName.index : Infinity, byPortal ? byPortal.index : Infinity);
    if (at !== Infinity) hits.push({ agent: p, at });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.agent);
}

/**
 * The connected, usable projects (plugins) a piece of text talks about.
 * `projects` = public project objects ({ id, name, usable, portalAgentId, baseUrl, manifest }).
 * Returns [{ id, name, persona, portal }] — one per mentioned portal that is connected.
 */
export function projectsMentioned(text, projects = []) {
  const wanted = mentionedPortalAgents(text);
  if (!wanted.length || !Array.isArray(projects)) return [];
  const out = [];
  for (const agent of wanted) {
    const p = projects.find((x) => x && x.usable !== false && portalAgentFor(x)?.id === agent.id);
    if (p && !out.some((o) => o.id === p.id)) out.push({ id: p.id, name: p.name, persona: agent.persona, portal: agent.portal });
  }
  return out;
}
