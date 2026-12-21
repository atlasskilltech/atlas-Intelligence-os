import { automationsCsv, listAutomations } from "@/lib/connectors/projects/automations";
import { ProjectError } from "@/lib/connectors/projects/projectRepo";
import { getActor } from "@/lib/context";
import { fail } from "@/lib/http/respond";

/** GET ?portal&state → CSV of every portal's automations (admins only). */
export async function GET(request) {
  try {
    const actor = await getActor();
    if (actor?.role !== "admin") throw new ProjectError("Only administrators can see every portal's automations.", 403);
    const sp = new URL(request.url).searchParams;
    const portal = sp.get("portal") || "";
    const state = sp.get("state") || "";
    const { rows, at } = await listAutomations();
    const list = rows.filter((r) => (!portal || r.projectId === portal) && (!state || r.state === state));
    return new Response(automationsCsv(list), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="automations-${at.slice(0, 10)}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return fail(err);
  }
}
