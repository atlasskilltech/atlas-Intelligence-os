import { connection } from "next/server";
import AgentAvatar from "@/components/agents/AgentAvatar";
import AutomationsLog from "@/components/automations/AutomationsLog";
import ConnectorsTabs from "@/components/connectors/ConnectorsTabs";
import EmailLog from "@/components/emailLog/EmailLog";
import PortalBrains from "@/components/connectors/PortalBrains";
import ProjectsSection from "@/components/connectors/ProjectsSection";
import SuperMemorySection from "@/components/connectors/SuperMemorySection";
import Icon from "@/components/ui/Icon";
import StorageNotice from "@/components/ui/StorageNotice";
import { getEncryptionKey } from "@/lib/config/env";
import { connectorOverview } from "@/lib/connectors";
import { listAutomations } from "@/lib/connectors/projects/automations";
import { listProjects, publicProject } from "@/lib/connectors/projects/projectRepo";
import { getPageActor } from "@/lib/context";
import { blocklistStatus } from "@/lib/emailLog/emailBlocklist";
import { queryEmails } from "@/lib/emailLog/emailLogStore";
import { PORTAL_AGENTS, SUPER_AGENT } from "@/lib/portals/portalAgents";

export const metadata = { title: "Plugins" };

/** Plain-language steps for connecting a portal, shown in the "Setup guide" tab. */
function SetupGuide({ isAdmin }) {
  const steps = [
    {
      title: "Create a key in the portal",
      body: "Open the ATLAS portal (CRM, Admissions, HRMS …), go to its IntelligenceOS Connector settings and generate a key. Choose what the key may access.",
    },
    {
      title: "Add the plugin here",
      body: "In All plugins, click Add, pick the portal from the list (it fills in the name and address), paste the key and click Connect.",
    },
    {
      title: `Let ${SUPER_AGENT.name} learn the portal`,
      body: `Open ${SUPER_AGENT.name} super memory and click Rebuild now. If a portal shows “Status only — set runs as”, open “Super memory runs as” and enter an admin's email for that portal.`,
    },
    {
      title: "Check the agent's brain",
      body: "Open Portal agent brains. Healthy means the portal's agent has a fresh picture of its data; it also lists the automations that data calls for.",
    },
  ];
  return (
    <div className="space-y-6">
      <ol className="grid gap-3 sm:grid-cols-2">
        {steps.map((s, i) => (
          <li key={s.title} className="rounded-xl border border-slate-200 bg-surface p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-ink">
              <span className="grid size-6 place-items-center rounded-full bg-brand-50 text-xs text-brand-700">{i + 1}</span>
              {s.title}
            </p>
            <p className="mt-1.5 text-sm text-slate-600">{s.body}</p>
          </li>
        ))}
      </ol>
      {!isAdmin && <p className="text-sm text-slate-500">Only administrators can add plugins. Ask an admin to connect a portal for you.</p>}
      <div>
        <h3 className="text-sm font-semibold text-ink">Which agent belongs to which portal</h3>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {PORTAL_AGENTS.map((a) => (
            <li key={a.id} className="flex items-center gap-3 rounded-lg border border-slate-100 p-2.5">
              <AgentAvatar agent={a} size={32} />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink">
                  {a.persona} <span className="font-normal text-slate-500">· {a.portal}</span>
                </span>
                <span className="block truncate text-xs text-slate-500" title={a.meaning}>
                  {a.meaning}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default async function ConnectorsPage() {
  await connection();
  const [overview, projects] = await Promise.all([connectorOverview(), listProjects()]);
  const actor = await getPageActor();
  const isAdmin = actor.role === "admin";
  // Email Log + block list (admins only): every email the portals sent, and the
  // addresses no portal may email. It lives here as a tab, not a page of its own.
  // Automations (admins only): every portal's own automations, live to deleted.
  const [emailLog, emailBlocklist, automations] = isAdmin
    ? await Promise.all([queryEmails({}, { limit: 100 }).catch(() => null), blocklistStatus(actor).catch(() => null), listAutomations().catch(() => null)])
    : [null, null, null];
  const email = overview.find((c) => c.id === "email");

  const tabs = [
    {
      id: "plugins",
      label: "All plugins",
      icon: <Icon name="plug" className="size-4" />,
      count: projects.length,
      hint: (
        <>
          Plugins let your agents use ATLAS apps. Every agent can also create a report, notify you and email you; those are built in.
          Actions that change data or send messages always ask for approval.
          {email && !email.ready && (
            <>
              {" "}
              Email isn&apos;t ready yet: {email.message}{" "}
              <a href="#settings/email" className="font-medium text-brand-600 hover:underline">
                Email sender
              </a>
            </>
          )}
        </>
      ),
      content: (
        <ProjectsSection
          initialProjects={projects.map(publicProject)}
          isAdmin={isAdmin}
          canStoreKeys={(getEncryptionKey() || "").length >= 16}
          showTitle={false}
        />
      ),
    },
    isAdmin && {
      id: "super-memory",
      label: `${SUPER_AGENT.name} super memory`,
      icon: <AgentAvatar src={SUPER_AGENT.avatar} name={SUPER_AGENT.name} size={18} />,
      hint: `What ${SUPER_AGENT.name} has learned from each connected portal's agent. Rebuild after connecting a plugin; set “runs as” for portals that need an admin's email.`,
      content: <SuperMemorySection />,
    },
    isAdmin && {
      id: "automations",
      label: "Automations",
      icon: <Icon name="bot" className="size-4" />,
      count: automations ? automations.rows.filter((r) => r.state === "live").length : undefined,
      hint: "Every automation the connected portals run — live, disabled, draft and deleted — with who created and owns it, when, its schedule and its last run. Click a row for every detail; Enable / Disable switches it in the portal itself, and changes made in a portal show here within 30 seconds.",
      content: automations ? (
        <AutomationsLog initial={automations} />
      ) : (
        <p className="text-sm text-slate-500">The automations could not be read just now. Reload the page to try again.</p>
      ),
    },
    isAdmin && {
      id: "email-log",
      label: "Email Log",
      icon: <Icon name="mail" className="size-4" />,
      hint: "Every email the connected portals sent, kept for 90 days (no message bodies). Block an address to stop every email to it from every portal — agent, system and external mail.",
      content:
        emailLog && emailBlocklist ? (
          <EmailLog
            initialLog={{ rows: emailLog.rows, total: emailLog.total, from: emailLog.from, to: emailLog.to }}
            initialBlocklist={emailBlocklist}
            portals={projects.map((p) => ({ id: p.id, name: p.name }))}
          />
        ) : (
          <p className="text-sm text-slate-500">The email log could not be read just now. Reload the page to try again.</p>
        ),
    },
    isAdmin && {
      id: "brains",
      label: "Portal agent brains",
      icon: <Icon name="cpu" className="size-4" />,
      hint: "Whether each portal's agent has a fresh picture of its data, and the automations it recommends.",
      content: <PortalBrains />,
    },
    {
      id: "setup",
      label: "Setup guide",
      icon: <Icon name="settings" className="size-4" />,
      hint: "Connecting a portal takes four steps. Each agent below appears on its plugin once connected.",
      content: <SetupGuide isAdmin={isAdmin} />,
    },
  ].filter(Boolean);

  return (
    <div className="w-full">
      <StorageNotice>
        Plugin connections are saved in the server&apos;s temporary folder and can disappear whenever Vercel restarts the app.
        Use the always-on server for connections you rely on.
      </StorageNotice>

      <h1 className="text-2xl font-semibold tracking-tight text-ink">Plugins</h1>
      <p className="mt-1 text-sm text-slate-500">Connect ATLAS portals, see what {SUPER_AGENT.name} knows about them, and check each portal agent&apos;s health.</p>

      <div className="mt-6">
        <ConnectorsTabs tabs={tabs} />
      </div>
    </div>
  );
}
