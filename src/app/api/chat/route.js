import { MESSAGE_MAX, answerQuestion, cleanProjectIds } from "@/lib/assistant/assistant";
import { appendToChat } from "@/lib/chats/chatRepo";
import { listProjects, publicProject } from "@/lib/connectors/projects/projectRepo";
import { projectsMentioned } from "@/lib/portals/portalAgents";
import { getActor } from "@/lib/context";
import { BadRequest, fail, ok, readJsonBody } from "@/lib/http/respond";

export const maxDuration = 120;

/**
 * POST { message, history?, projects?: string[], mode?: "auto" | "ask" | "agent", voice?: { language?: string }, tz?: string, chatId?, save? }
 *   → { route: "answer", answer, sources, meta, chat? }   a direct answer (read-only lookups)
 *     With save: true the question and answer are saved to the person's chat
 *     history (a new chat, or `chatId`); `chat` is its sidebar entry.
 *   → { route: "agent", reason }                   this is work to automate: open the agent builder
 * Both may carry `autoConnected: [{ id, name, persona, portal }]`: the plugins
 * the message named (by agent name — AILA, MIRA… — or portal name). They are
 * added to the chosen plugins for this question, and the browser adds them to
 * its "Add plugins" picker. An answer may also carry `accessDenied`
 * ({ portal, requiredRole, message }) when a portal refused this person: the
 * browser shows it as the red "Access required" popup.
 */

/** Connected plugins the message names (never throws: a listing failure just adds none). */
async function mentionedPlugins(message) {
  try {
    return projectsMentioned(message, (await listProjects()).map(publicProject));
  } catch (err) {
    console.error("[chat] could not match plugins:", err?.message);
    return [];
  }
}
export async function POST(request) {
  try {
    const body = await readJsonBody(request, 200_000);
    const actor = await getActor();
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (!message) throw new BadRequest("Type a question or a task.");
    if (message.length > MESSAGE_MAX) throw new BadRequest(`Message is too long (max ${MESSAGE_MAX} characters).`);
    const mode = ["auto", "ask", "agent"].includes(body.mode) ? body.mode : "auto";
    const autoConnected = await mentionedPlugins(message);
    if (mode === "agent") return ok({ route: "agent", reason: "", autoConnected });

    // Plugins the person picked, plus the ones the message names. With none
    // picked every plugin is already open; the named ones are still the focus.
    const picked = cleanProjectIds(body.projects) || [];
    const projectIds = picked.length ? [...new Set([...picked, ...autoConnected.map((p) => p.id)])] : null;

    const result = await answerQuestion({
      message,
      history: body.history,
      projectIds,
      focus: autoConnected,
      mode,
      actor,
      voice: body.voice && typeof body.voice === "object" ? { language: body.voice.language } : null,
      // The browser's IANA zone (validated server-side; IST when missing). The hour is computed here, never taken from the client.
      tz: typeof body.tz === "string" ? body.tz.slice(0, 64) : null,
    });
    if (body.save === true && result.route === "answer") {
      try {
        result.chat = await appendToChat(actor, body.chatId, [
          { role: "user", content: message },
          { role: "assistant", content: result.answer, sources: result.sources },
        ]);
      } catch (err) {
        // The answer still goes back; only the history entry is missing.
        console.error("[chat] could not save chat:", err?.message);
      }
    }
    return ok({ ...result, autoConnected });
  } catch (err) {
    return fail(err);
  }
}
