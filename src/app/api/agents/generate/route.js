import { normalizeAgentConfig } from "@/lib/agents/agentConfig";
import { getActor } from "@/lib/context";
import { cleanProjectIds } from "@/lib/assistant/assistant";
import { BadRequest, fail, ok, readJsonBody } from "@/lib/http/respond";
import { PROMPT_MAX, PROMPT_MIN, generateAgent, refineAgent } from "@/lib/planner/planner";
import { listProjects, publicProject } from "@/lib/connectors/projects/projectRepo";
import { projectsMentioned } from "@/lib/portals/portalAgents";

/**
 * The picked plugins plus the ones the text names (AILA, MIRA, "ATLAS CRM" …).
 * With nothing picked every plugin is open already, so nothing is narrowed.
 */
async function withMentioned(picked, text) {
  if (!picked?.length) return picked;
  try {
    const found = projectsMentioned(text, (await listProjects()).map(publicProject));
    return [...new Set([...picked, ...found.map((p) => p.id)])];
  } catch {
    return picked;
  }
}

// Planning with a reasoning model can take a while; allow up to 2 minutes (Vercel honours this).
export const maxDuration = 120;

function checkText(value, label) {
  if (typeof value !== "string") throw new BadRequest(`${label} is required.`);
  const text = value.trim();
  if (text.length < PROMPT_MIN) throw new BadRequest(`${label} is too short — describe the task in a sentence or two.`);
  if (text.length > PROMPT_MAX) throw new BadRequest(`${label} is too long (max ${PROMPT_MAX} characters).`);
  return text;
}

/**
 * POST { prompt, projects? }      → generate a new agent draft (projects = connector ids the employee picked)
 * POST { agent, instruction }     → revise an existing draft
 * Returns { agent, warnings, meta: { model, usage, costUsd, latencyMs } }.
 */
export async function POST(request) {
  try {
    const body = await readJsonBody(request, 100_000);
    const actor = await getActor();
    const who = { userEmail: actor.email || null, actorId: actor.id, projectIds: cleanProjectIds(body.projects) };

    if (body.agent !== undefined) {
      const instruction = checkText(body.instruction, "Change request");
      if (!body.agent || typeof body.agent !== "object") throw new BadRequest("Invalid agent draft.");
      // Never trust a client-supplied draft: re-normalise it before sending it to the model.
      const { config } = normalizeAgentConfig(body.agent);
      who.projectIds = await withMentioned(who.projectIds, instruction);
      return ok(await refineAgent(config, instruction, who));
    }

    const prompt = checkText(body.prompt, "Task description");
    who.projectIds = await withMentioned(who.projectIds, prompt);
    return ok(await generateAgent(prompt, who));
  } catch (err) {
    return fail(err);
  }
}
