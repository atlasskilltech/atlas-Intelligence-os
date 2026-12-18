import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";
import { listPeople } from "@/lib/users/userRepo";

/**
 * GET → { people: [{ id, name, email }] } — approver choices for an agent.
 * Without a database (local mode) only the signed-in person is offered.
 */
export async function GET() {
  try {
    const actor = await getActor();
    let people = [];
    try {
      people = await listPeople();
    } catch {
      people = [];
    }
    if (!people.some((p) => p.id === actor.id)) people.unshift({ id: actor.id, name: actor.name || actor.email || actor.id, email: actor.email || null });
    return ok({ people });
  } catch (err) {
    return fail(err);
  }
}
