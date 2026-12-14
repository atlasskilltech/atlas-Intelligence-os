"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import ConnectorPicker, { loadSelectedConnectors } from "@/components/agents/ConnectorPicker";
import { showAccessDenied } from "@/components/ui/AccessDeniedDialog";
import PromptComposer from "@/components/agents/PromptComposer";
import Icon from "@/components/ui/Icon";
import { Spinner } from "@/components/ui/States";
import { cn } from "@/components/ui/cn";
import { useHomeMode } from "@/components/layout/HomeMode";
import { SUPER_AGENT } from "@/lib/portals/portalAgents";
import { browserTimeZone } from "@/components/home/WelcomeGreeting";


/** Minimal safe text renderer: paragraphs, "- " bullets and **bold**. No HTML injection. */
function Rich({ text }) {
  const inline = (line, k) =>
    line.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
        <strong key={`${k}-${i}`} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      ) : (
        part
      ),
    );
  const blocks = [];
  let list = null;
  text.split("\n").forEach((raw, i) => {
    const bullet = raw.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      if (!list) blocks.push((list = { type: "ul", items: [] }));
      list.items.push(inline(bullet[1], i));
      return;
    }
    list = null;
    if (raw.trim()) blocks.push({ type: "p", content: inline(raw, i) });
  });
  return (
    <div className="space-y-2 text-[15px] leading-6 text-slate-700">
      {blocks.map((b, i) =>
        b.type === "ul" ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {b.items.map((it, j) => (
              <li key={j}>{it}</li>
            ))}
          </ul>
        ) : (
          <p key={i} className="whitespace-pre-wrap">
            {b.content}
          </p>
        ),
      )}
    </div>
  );
}

/**
 * Home prompt: a question gets a direct answer right here (read-only lookups
 * in the selected connectors); work to automate goes to the agent builder.
 * Chats are saved and listed in the sidebar; `chatId` + `initialThread` reopen one.
 * "+ New" in the sidebar remounts it (new key) to start a fresh chat.
 */
export default function HomeAssistant(props) {
  const { newChatNonce } = useHomeMode();
  return <Assistant key={newChatNonce} {...props} />;
}

function Assistant({ suggestions = [], chatId: initialChatId = null, initialThread = [] }) {
  const router = useRouter();
  const [projects, setProjects] = useState([]);
  // Plugins added because a message in THIS chat named them. Shown with the
  // picked ones, never remembered, gone when a new chat starts.
  const [autoIds, setAutoIds] = useState([]);
  const { mode: pickedMode, upsertChat, startNewChat } = useHomeMode(); // picked with the Chat / Agent switch in the sidebar
  // A saved chat continues as a chat, whatever the switch says.
  const mode = initialChatId ? "ask" : pickedMode;
  const [chatId, setChatId] = useState(initialChatId);
  const [thread, setThread] = useState(initialThread); // { role: "user"|"assistant", content, sources?, error?, agentPrompt? }
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);

  useEffect(() => {
    queueMicrotask(() => setProjects(loadSelectedConnectors()));
  }, []);
  useEffect(() => {
    if (thread.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [thread, busy]);

  const toAgent = (text, ids = projects) => {
    const q = new URLSearchParams({ prompt: text });
    if (ids.length) q.set("projects", ids.join(","));
    router.push(`/agents/new?${q}`);
  };

  /**
   * The plugins a message named (AILA, "ATLAS CRM" …) join the picker on their
   * own, so the person never has to pick the portal they just mentioned.
   * Returns the new selection.
   */
  function addMentioned(found = []) {
    const extra = found.map((p) => p?.id).filter((id) => id && !projects.includes(id));
    if (!extra.length) return projects;
    setAutoIds((a) => [...new Set([...a, ...extra])]);
    const next = [...projects, ...extra];
    setProjects(next);
    return next;
  }

  async function send(text) {
    if (busy) return;
    if (mode === "agent") {
      // Ask the server which plugins the task names, then open the builder with them.
      setBusy(true);
      let ids = projects;
      try {
        const r = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: text, mode: "agent", projects }),
        });
        const d = await r.json().catch(() => ({}));
        // Agent mode: the builder gets the picked plugins plus the ones THIS task names.
        if (r.ok) ids = [...new Set([...projects.filter((id) => !autoIds.includes(id)), ...(d.autoConnected || []).map((p) => p.id)])];
      } catch {
        /* open the builder with the picked plugins */
      } finally {
        setBusy(false);
      }
      return toAgent(text, ids);
    }
    const history = thread.filter((m) => !m.error && !m.agentPrompt).map(({ role, content }) => ({ role, content }));
    setThread((t) => [...t, { role: "user", content: text }]);
    setBusy(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, history, projects, mode, chatId, save: true, tz: browserTimeZone() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || "Something went wrong. Please try again.");
      const ids = addMentioned(data.autoConnected);
      if (data.accessDenied) showAccessDenied(data.accessDenied);
      if (data.route === "agent") {
        setThread((t) => [
          ...t,
          { role: "assistant", content: "This looks like work to automate, so I'll set up an agent for it…", agentPrompt: text },
        ]);
        toAgent(text, ids);
        return;
      }
      setThread((t) => [
        ...t,
        { role: "assistant", content: data.answer, sources: data.sources || [], connected: (data.autoConnected || []).map((p) => `${p.persona} · ${p.name}`) },
      ]);
      if (data.chat) {
        upsertChat(data.chat);
        if (data.chat.id !== chatId) {
          setChatId(data.chat.id);
          // Give the new chat its own address without reloading the page.
          window.history.replaceState(null, "", `/chat/${data.chat.id}`);
        }
      }
    } catch (err) {
      setThread((t) => [...t, { role: "assistant", content: err.message, error: true }]);
    } finally {
      setBusy(false);
    }
  }

  const uniqueSources = (s = []) => [...new Map(s.map((x) => [`${x.project}|${x.action}`, x])).values()];

  return (
    <div className="w-full">
      {thread.length > 0 && (
        <div className="mb-4 space-y-4">
          {thread.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="flex justify-end">
                <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand-500 px-4 py-2 text-[15px] text-white">{m.content}</p>
              </div>
            ) : (
              <div key={i} className="flex gap-3">
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-600">
                  <Icon name={m.error ? "alert" : "sparkles"} className="size-4" />
                </span>
                <div
                  className={cn(
                    "min-w-0 flex-1 rounded-2xl rounded-tl-md border px-4 py-3",
                    m.error ? "border-red-200 bg-red-50 text-red-700" : "border-slate-200 bg-surface",
                  )}
                >
                  {m.connected?.length > 0 && (
                    <p className="mb-2 inline-flex flex-wrap items-center gap-1.5 text-[11px] text-brand-700">
                      <Icon name="plug" className="size-3" />
                      Talking to {m.connected.join(", ")}
                    </p>
                  )}
                  {m.error ? <p className="text-sm">{m.content}</p> : <Rich text={m.content} />}
                  {m.sources?.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {uniqueSources(m.sources).map((s) => (
                        <span key={`${s.project}|${s.action}`} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">
                          <Icon name="plug" className="size-3" />
                          {s.project} · {s.action}
                        </span>
                      ))}
                    </div>
                  )}
                  {!m.error && !m.agentPrompt && i > 0 && (
                    <button
                      type="button"
                      onClick={() => toAgent(thread[i - 1].content)}
                      className="mt-2 text-xs font-medium text-brand-600 hover:text-brand-700"
                    >
                      Automate this as an agent →
                    </button>
                  )}
                </div>
              </div>
            ),
          )}
          {busy && (
            <div className="flex items-center gap-3 pl-10 text-sm text-slate-500">
              <Spinner /> Looking it up…
            </div>
          )}
          <div ref={endRef} />
        </div>
      )}

      <PromptComposer
        autoFocus
        disabled={busy}
        key={thread.length}
        placeholder={
          mode === "agent"
            ? "Describe the task the agent should do…"
            : thread.length
              ? `Ask ${SUPER_AGENT.name} a follow-up…`
              : `Ask ${SUPER_AGENT.name} a question…`
        }
        onSubmit={send}
        toolbar={
          <div className="flex min-w-0 items-center gap-1.5">
            <ConnectorPicker
              value={projects}
              notRemembered={autoIds}
              onChange={(ids) => {
                setProjects(ids);
                setAutoIds((a) => a.filter((id) => ids.includes(id)));
              }}
              disabled={busy}
            />
            <Link
              href="/voice"
              title={`Talk to ${SUPER_AGENT.name} (Hindi, English and more)`}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-navy-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-700 dark:bg-brand-600 dark:hover:bg-brand-500"
            >
              <Icon name="mic" className="size-3.5" />
              Voice
            </Link>
          </div>
        }
        suggestions={thread.length ? [] : suggestions}
        footer={
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <Icon name={mode === "agent" ? "code" : "chatSearch"} className="size-3.5" />
              {mode === "agent" ? "Agent: your text opens the agent builder" : `Chat with ${SUPER_AGENT.name}: answers only, nothing is changed`}
            </span>
            {thread.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (chatId) router.push("/");
                  startNewChat();
                }}
                className="ml-2 rounded-full px-2.5 py-1 text-slate-500 hover:bg-slate-100"
              >
                New chat
              </button>
            )}
          </div>
        }
      />
    </div>
  );
}
