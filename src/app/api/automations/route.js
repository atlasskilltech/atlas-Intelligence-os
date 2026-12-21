import { listAutomations, refreshAllAutomations } from "@/lib/connectors/projects/automations";
import { ProjectError } from "@/lib/connectors/projects/projectRepo";
import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";

export const maxDuration = 120;

const requireAdmin = (actor) => {
  if (actor?.role !== "admin") throw new ProjectError("Only administrators can see every portal's automations.", 403);
};

/** GET → { rows, portals, at }: every portal's automations as last reported (admins only). */
export async function GET() {
  try {
    requireAdmin(await getActor());
    return ok(await listAutomations());
  } catch (err) {
    return fail(err);
  }
}

/** POST → asks every connected portal for its automations now, then answers like GET + { refreshed }. */
export async function POST() {
  try {
    const actor = await getActor();
    requireAdmin(actor);
    return ok(await refreshAllAutomations(actor));
  } catch (err) {
    return fail(err);
  }
}
