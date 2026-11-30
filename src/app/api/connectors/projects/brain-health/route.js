import { brainHealth } from "@/lib/connectors/projects/brainHealth";
import { ProjectError } from "@/lib/connectors/projects/projectRepo";
import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";

export const maxDuration = 60;

/** GET → each connected portal's brain health + open automation advice. Admins only; reads only. */
export async function GET() {
  try {
    const actor = await getActor();
    if (actor.role !== "admin") throw new ProjectError("Only administrators can check portal brains.", 403);
    return ok({ health: await brainHealth({ userEmail: actor.email || null }) });
  } catch (err) {
    return fail(err);
  }
}
