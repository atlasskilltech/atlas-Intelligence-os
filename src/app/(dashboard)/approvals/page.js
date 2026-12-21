import { connection } from "next/server";
import ApprovalsInbox from "@/components/approvals/ApprovalsInbox";
import { listInbox } from "@/lib/approvals/approvals";
import { getPageActor } from "@/lib/context";

export const metadata = { title: "Approvals" };

/**
 * Everything any agent is waiting on a person for: each portal agent's proposed
 * changes and IntelligenceOS runs paused at an approval step (docs/AGENT_API_SPEC.md §2d).
 */
export default async function ApprovalsPage({ searchParams }) {
  await connection();
  const actor = await getPageActor();
  const sp = await searchParams;
  const initial = await listInbox(actor);
  return (
    <div className="w-full">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Approvals</h1>
      <p className="mt-1 text-sm text-slate-500">
        Changes your agents have prepared. Nothing is changed in any portal until a person approves it (or an autonomy policy an administrator set allows it) — and the portal still checks every change.
      </p>
      <div className="mt-6">
        <ApprovalsInbox initial={initial} isAdmin={actor.role === "admin"} focusKey={typeof sp?.item === "string" ? sp.item : ""} initialTab={["decided", "settings", "autonomy"].includes(sp?.tab) && (sp.tab === "decided" || actor.role === "admin") ? sp.tab : "waiting"} initialPortal={typeof sp?.portal === "string" ? sp.portal.slice(0, 80) : ""} />
      </div>
    </div>
  );
}
