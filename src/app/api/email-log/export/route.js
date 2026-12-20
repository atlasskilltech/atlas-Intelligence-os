import { getActor } from "@/lib/context";
import { fail } from "@/lib/http/respond";
import { requireAdmin } from "@/lib/emailLog/emailBlocklist";
import { filtersFromUrl as filtersOf, queryEmails, toCsv } from "@/lib/emailLog/emailLogStore";

/** GET ?portal&kind&status&from&to&q → CSV of the matching rows (admins only) */
export async function GET(request) {
  try {
    requireAdmin(await getActor());
    const r = await queryEmails(filtersOf(request.url), { all: true });
    return new Response(toCsv(r.rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="email-log-${r.from}-to-${r.to}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return fail(err);
  }
}
