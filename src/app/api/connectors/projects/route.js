import { scheduleSuperMemory } from "@/lib/memory/superMemory";
import { pushSnapshot } from "@/lib/connectors/projects/agentPush";
import { registerEvents } from "@/lib/connectors/projects/projectEvents";
import { connectProject, getProject, listProjects, publicProject } from "@/lib/connectors/projects/projectRepo";
import { pushBlocklistTo } from "@/lib/emailLog/emailBlocklist";
import { getActor } from "@/lib/context";
import { fail, ok, readJsonBody } from "@/lib/http/respond";

export const maxDuration = 60;

/** GET → { projects } (never the key; only its last 4 characters) */
export async function GET() {
  try {
    return ok({ projects: (await listProjects()).map(publicProject) });
  } catch (err) {
    return fail(err);
  }
}

/** POST { name, baseUrl, key } → checks the key with the project, then saves → { project } */
export async function POST(request) {
  try {
    const body = await readJsonBody(request);
    const rec = await connectProject((await getActor()), { name: body.name, baseUrl: body.baseUrl, key: body.key, delegated: body.delegated === true, portalAgentId: body.portalAgentId });
    // Two-way projects: register our event callback (best effort; outcome on the project).
    if (rec.manifest?.events) await registerEvents(rec.id).catch(() => null);
    // Projects that list our agents (§2c) get them now.
    if (rec.manifest?.intosAgents) await pushSnapshot(rec.id).catch(() => null);
    // Email Log contract v1: a portal that takes the block list gets it on connect.
    if (rec.manifest?.emailBlocklist) await pushBlocklistTo(rec.id);
    // NEXUS super memory: fetch this portal's memory/brain in the background (never on this request).
    scheduleSuperMemory({ projectIds: [rec.id], reason: "connected" });
    return ok({ project: publicProject(rec.manifest?.events || rec.manifest?.intosAgents ? await getProject(rec.id) : rec) }, 201);
  } catch (err) {
    return fail(err);
  }
}
