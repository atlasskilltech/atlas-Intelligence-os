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
    nameMatch: /career\s*(services|connect)/i,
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
    nameMatch: /international/i,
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
];

const BY_ACTION = new Map();
for (const p of PORTAL_AGENTS) {
  BY_ACTION.set(p.askAction, p);
  BY_ACTION.set(p.brainAction, p);
  BY_ACTION.set(p.memoryAction, p);
  BY_ACTION.set(p.activityAction, p);
}

/** Connect-form presets, in display order (only portals with a known or placeholder URL). */
export function portalPresets() {
  return PORTAL_AGENTS.filter((p) => p.preset).map((p) => ({
    id: p.id,
    label: p.portal,
    name: p.portal,
    persona: p.persona,
    baseUrl: p.preset.baseUrl,
    keyHint: p.preset.keyHint,
    delegated: !!p.preset.delegated,
    hostPlaceholder: !!p.preset.hostPlaceholder,
  }));
}

export const getPortalAgent = (id) => PORTAL_AGENTS.find((p) => p.id === id) || null;

/**
 * The portal agent behind a connected project, or null.
 * Matches the manifest's ask/brain/memory action ids first (exact), then the name.
 * Accepts a project ({ name, manifest: { actions } }) or { name, actions }.
 */
export function portalAgentFor(project) {
  if (!project) return null;
  const actions = project.manifest?.actions || project.actions || [];
  for (const a of actions) {
    const hit = BY_ACTION.get(a?.id);
    if (hit) return hit;
  }
  const name = String(project.name || project.manifest?.project?.name || "");
  if (!name) return null;
  // Longest-specific first: "ATLAS Dashboard admissions" is the Dashboard, not Admissions.
  const order = ["dashboard", "career_services", "international", "learnx", "hrms", "crm", "admissions"];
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
