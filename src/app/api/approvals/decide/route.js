import { after } from "next/server";
import { decide } from "@/lib/approvals/approvals";
import { getActor } from "@/lib/context";
import { executeRun } from "@/lib/engine/runner";
import { fail, ok, readJsonBody } from "@/lib/http/respond";
import { publicRun } from "@/lib/runs/runRepo";

export const maxDuration = 120;

/**
 * POST { key, decision: "approve" | "reject", note? } → { item?, result?, run? }
 * A portal proposal is decided in the portal itself, as the signed-in person.
 * A paused IntelligenceOS run continues in the background.
 */
export async function POST(request) {
  try {
    const body = await readJsonBody(request);
    const r = await decide(await getActor(), body.key, { decision: body.decision, note: body.note });
    if (r.run) {
      after(() => executeRun(r.run.id));
      return ok({ run: publicRun(r.run) });
    }
    return ok(r);
  } catch (err) {
    return fail(err);
  }
}
