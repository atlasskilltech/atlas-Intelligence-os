import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";
import { blocklistStatus, pushBlocklist, refreshStaleManifests, requireAdmin } from "@/lib/emailLog/emailBlocklist";

export const maxDuration = 60;

/** POST → "Check portals & push": re-reads portals, then sends the list to every connected portal that takes it */
export async function POST() {
  try {
    const actor = await getActor();
    requireAdmin(actor);
    // Re-read every portal that did not take the list yet (it may have been updated since it was connected), then push.
    await refreshStaleManifests({ force: true });
    const pushes = await pushBlocklist();
    return ok({ pushes, status: await blocklistStatus(actor, { recheck: false }) });
  } catch (err) {
    return fail(err);
  }
}
