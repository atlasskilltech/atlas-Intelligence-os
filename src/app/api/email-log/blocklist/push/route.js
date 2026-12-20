import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";
import { blocklistStatus, pushBlocklist, requireAdmin } from "@/lib/emailLog/emailBlocklist";

export const maxDuration = 60;

/** POST → "Push block list now": sends the list to every connected portal that takes it */
export async function POST() {
  try {
    const actor = await getActor();
    requireAdmin(actor);
    const pushes = await pushBlocklist();
    return ok({ pushes, status: await blocklistStatus(actor) });
  } catch (err) {
    return fail(err);
  }
}
