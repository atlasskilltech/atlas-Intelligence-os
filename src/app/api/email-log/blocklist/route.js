import { getActor } from "@/lib/context";
import { fail, ok, readJsonBody } from "@/lib/http/respond";
import { addBlocked, blocklistStatus, removeBlocked } from "@/lib/emailLog/emailBlocklist";

export const maxDuration = 60;

/** GET → { version, blocked, portals } (admins only) */
export async function GET() {
  try {
    return ok(await blocklistStatus(await getActor()));
  } catch (err) {
    return fail(err);
  }
}

/** POST { email, reason } → adds the address and pushes the list to every portal */
export async function POST(request) {
  try {
    const actor = await getActor();
    const body = await readJsonBody(request);
    const r = await addBlocked(actor, body);
    return ok({ ...r, status: await blocklistStatus(actor) }, r.added ? 201 : 200);
  } catch (err) {
    return fail(err);
  }
}

/** DELETE ?email= → removes the address and pushes the list to every portal */
export async function DELETE(request) {
  try {
    const actor = await getActor();
    const r = await removeBlocked(actor, new URL(request.url).searchParams.get("email") || "");
    return ok({ ...r, status: await blocklistStatus(actor) });
  } catch (err) {
    return fail(err);
  }
}
