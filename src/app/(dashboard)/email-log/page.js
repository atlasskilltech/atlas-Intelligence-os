import { connection } from "next/server";
import EmailLog from "@/components/emailLog/EmailLog";
import PageHeader from "@/components/ui/PageHeader";
import { Alert } from "@/components/ui/States";
import { listProjects } from "@/lib/connectors/projects/projectRepo";
import { getPageActor } from "@/lib/context";
import { blocklistStatus } from "@/lib/emailLog/emailBlocklist";
import { queryEmails } from "@/lib/emailLog/emailLogStore";

export const metadata = { title: "Email Log" };

/**
 * Email Log (admins only): every email every connected ATLAS portal sent, and
 * the block list that stops all mail to an address on every portal.
 */
export default async function EmailLogPage() {
  await connection();
  const actor = await getPageActor();
  if (actor.role !== "admin") {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Email Log" />
        <Alert tone="warning">Only administrators can see the email log and the block list.</Alert>
      </div>
    );
  }
  const [log, blocklist, projects] = await Promise.all([
    queryEmails({}, { limit: 100 }),
    blocklistStatus(actor),
    listProjects().catch(() => []),
  ]);
  return (
    <EmailLog
      initialLog={{ rows: log.rows, total: log.total, from: log.from, to: log.to }}
      initialBlocklist={blocklist}
      portals={projects.map((p) => ({ id: p.id, name: p.name }))}
    />
  );
}
