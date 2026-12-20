import { scheduleSuperMemory } from "@/lib/memory/superMemory";
import { clearUserManifestCache } from "@/lib/connectors/projects/projectConnector";
import { pushSnapshot } from "@/lib/connectors/projects/agentPush";
import { registerEvents } from "@/lib/connectors/projects/projectEvents";
import { getProject, publicProject, syncProject } from "@/lib/connectors/projects/projectRepo";
import { pushBlocklistTo } from "@/lib/emailLog/emailBlocklist";
import { getActor } from "@/lib/context";
import { fail, ok } from "@/lib/http/respond";

export const maxDuration = 60;

/** POST → re-reads what the key allows → { project } (status "error" + lastError if the project refused) */
export async function POST(_request, { params }) {
  try {
    const { id } = await params;
    clearUserManifestCache();
    const p = await syncProject((await getActor()), id);
    // Re-checking access also re-registers the event callback (new APP_URL, lost secret …).
    if (p.status === "connected" && p.manifest?.events) await registerEvents(id).catch(() => null);
    // …and re-sends our agents to projects that list them (§2c).
    if (p.status === "connected" && p.manifest?.intosAgents) await pushSnapshot(id).catch(() => null);
    // …and re-sends the email block list (Email Log contract v1).
    if (p.status === "connected" && p.manifest?.emailBlocklist) await pushBlocklistTo(id);
    // NEXUS super memory: fetch this portal's memory/brain in the background (never on this request).
    if (p.status === "connected") scheduleSuperMemory({ projectIds: [id], reason: "synced" });
    return ok({ project: publicProject(p.manifest?.events || p.manifest?.intosAgents ? await getProject(id) : p) });
  } catch (err) {
    return fail(err);
  }
}
