import { savePortalSettings } from "@/lib/approvals/approvals";
import { getActor } from "@/lib/context";
import { fail, ok, readJsonBody } from "@/lib/http/respond";

/** PUT { projectId, notify?: [email] } → { settings } (admins only). */
export async function PUT(request) {
  try {
    const body = await readJsonBody(request);
    const patch = {};
    if ("notify" in body) patch.notify = body.notify;
    return ok({ settings: await savePortalSettings(await getActor(), String(body.projectId || ""), patch) });
  } catch (err) {
    return fail(err);
  }
}
