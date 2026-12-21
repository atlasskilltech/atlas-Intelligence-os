import { listInbox, refreshInbox } from "@/lib/approvals/approvals";
import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";

export const maxDuration = 120;

/** GET → { items, decided, portals, at }: everything waiting for this person, and recent outcomes. */
export async function GET() {
  try {
    return ok(await listInbox(await getActor()));
  } catch (err) {
    return fail(err);
  }
}

/** POST → asks every connected portal for what is waiting now, then answers like GET + { refreshed }. */
export async function POST() {
  try {
    return ok(await refreshInbox(await getActor()));
  } catch (err) {
    return fail(err);
  }
}
