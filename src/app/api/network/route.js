import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";
import { buildNetwork } from "@/lib/activity/agentNetwork";

export const maxDuration = 30;

/**
 * GET → the Agent Network: NEXUS + every portal agent with its live status,
 * today's counts, recent activity and a merged feed. Any signed-in user may read
 * it (titles carry no personal values; NEXUS runs follow the person's run visibility).
 * Polled every 5 s by /network; portal pulls are cached for 60 s server-side.
 */
export async function GET() {
  try {
    const actor = await getActor();
    return ok({ network: await buildNetwork({ actor }) });
  } catch (err) {
    return fail(err);
  }
}
