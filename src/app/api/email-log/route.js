import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";
import { requireAdmin } from "@/lib/emailLog/emailBlocklist";
import { filtersFromUrl as filtersOf, queryEmails } from "@/lib/emailLog/emailLogStore";
import { listProjects } from "@/lib/connectors/projects/projectRepo";

/** GET ?portal&kind&status&from&to&q&limit&offset → { rows, total, from, to, portals } (admins only) */
export async function GET(request) {
  try {
    requireAdmin(await getActor());
    const sp = new URL(request.url).searchParams;
    const r = await queryEmails(filtersOf(request.url), { limit: Number(sp.get("limit")) || 100, offset: Number(sp.get("offset")) || 0 });
    const portals = (await listProjects().catch(() => [])).map((p) => ({ id: p.id, name: p.name }));
    return ok({ rows: r.rows, total: r.total, from: r.from, to: r.to, portals });
  } catch (err) {
    return fail(err);
  }
}
