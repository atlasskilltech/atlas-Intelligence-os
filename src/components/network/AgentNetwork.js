"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import AgentAvatar, { STATUS_LABEL } from "@/components/agents/AgentAvatar";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import Icon from "@/components/ui/Icon";
import { cn } from "@/components/ui/cn";
import StatusIcon, { ACTIVITY_STATUS, AGENT_STATUS, StatusLegend, agentStatuses, statusText } from "./StatusIcon";

const POLL_MS = 5_000;
const RADIUS = 36; // % of the square, from the centre

const STATE_TONE = { working: "success", active: "success", waiting: "warning", idle: "neutral", unreachable: "danger", offline: "neutral", connected: "brand" };
const ACT_TONE = { started: "success", waiting: "warning", done: "neutral", failed: "danger" };
const ACT_LABEL = { started: "Working", waiting: "Waiting", done: "Done", failed: "Failed" };

function ago(iso, now) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "—";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86_400) return `${Math.round(s / 3600)}h ago`;
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(t));
}

/** Where agent i of n sits on the circle (percent of the square), first one at the top. */
export function nodePosition(i, n, radius = RADIUS) {
  const a = (-90 + (i * 360) / n) * (Math.PI / 180);
  return { x: 50 + radius * Math.cos(a), y: 50 + radius * Math.sin(a) };
}

export default function AgentNetwork({ initial }) {
  const [net, setNet] = useState(initial);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState(null);
  const [now, setNow] = useState(() => Date.parse(initial?.generatedAt || "") || 0);
  const timer = useRef(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/network", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
      setNet(data.network);
      setNow(Date.parse(data.network.generatedAt) || Date.now());
      setError("");
    } catch (err) {
      setError(err.message || "Could not refresh.");
    }
  }, []);

  useEffect(() => {
    const tick = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") load();
    };
    timer.current = setInterval(tick, POLL_MS);
    return () => clearInterval(timer.current);
  }, [load]);

  useEffect(() => {
    if (!openId) return;
    const onKey = (e) => e.key === "Escape" && setOpenId(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openId]);

  const agents = net?.agents || [];
  const all = net ? [net.nexus, ...agents] : [];
  const open = all.find((a) => a.id === openId) || null;

  return (
    <div className="w-full">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-extrabold tracking-tight text-brand-500">Agent Network</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            NEXUS and every ATLAS portal agent, live. Click an agent to see what it is doing, what waits for you and how fresh its memory is.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone="brand">{net?.counts?.connected ?? 0} of {agents.length} connected</Badge>
          <Badge tone="success">{net?.counts?.working ?? 0} working</Badge>
          <Link href="/approvals" title="Open the Approvals inbox">
            <Badge tone="warning">{net?.counts?.waiting ?? 0} waiting for you</Badge>
          </Link>
          <span className="inline-flex items-center gap-1.5 text-slate-500" title={error || "Updates every 5 seconds"}>
            <span className={cn("size-2 rounded-full", error ? "bg-red-500" : "bg-emerald-500")} />
            {error ? "Reconnecting…" : "Live"}
          </span>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card>
          <NetworkGraph nexus={net?.nexus} agents={agents} onOpen={setOpenId} />
          <StatusLegend className="border-t border-slate-100 px-4 py-3" />
        </Card>
        {/* On wide screens the feed fills exactly the graph card's height and scrolls inside it. */}
        <div className="relative">
          <Feed feed={net?.feed || []} now={now} onOpen={setOpenId} />
        </div>
      </div>

      {open && <Drawer agent={open} now={now} onClose={() => setOpenId(null)} />}
    </div>
  );
}

function NetworkGraph({ nexus, agents, onOpen }) {
  const pos = agents.map((_, i) => nodePosition(i, agents.length));
  return (
    <div
      className="relative mx-auto mb-10 mt-1 aspect-square w-full max-w-[720px] 2xl:aspect-[3/2] 2xl:max-w-[1040px] [--hub:clamp(56px,16vw,104px)] [--node:clamp(38px,10vw,64px)]"
      role="group"
      aria-label="Agent Network"
    >
      <div aria-hidden="true" className="absolute inset-[12%] rounded-full border border-dashed border-slate-200" />
      {/* Stretches with the box (an oval on wide screens); strokes stay in screen pixels. */}
      <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
        {agents.map((a, i) => {
          const working = a.state === "working";
          return (
            <line
              key={a.id}
              x1="50"
              y1="50"
              x2={pos[i].x}
              y2={pos[i].y}
              stroke={a.connected && a.state !== "offline" ? a.color : "currentColor"}
              strokeOpacity={working ? 0.9 : a.connected ? 0.35 : 0.15}
              strokeWidth={working ? 3.5 : 2}
              strokeDasharray={a.connected ? undefined : "4 8"}
              vectorEffect="non-scaling-stroke"
              className={cn(!a.connected && "text-slate-400", working && "net-flow")}
            />
          );
        })}
      </svg>
      {nexus && (
        <Node agent={nexus} x={50} y={50} hub onOpen={onOpen} />
      )}
      {agents.map((a, i) => (
        <Node key={a.id} agent={a} x={pos[i].x} y={pos[i].y} onOpen={onOpen} />
      ))}
    </div>
  );
}

function Node({ agent, x, y, hub = false, onOpen }) {
  const state = agent.connected ? agent.state : "offline";
  const { connection, activity } = agentStatuses(agent);
  const said = [AGENT_STATUS[connection].label, activity && statusText(activity, agent.waitingConfirmations)].filter(Boolean).join(", ");
  const [roleName, roleWhere] = String(agent.role || "").split(" · ");
  return (
    <button
      type="button"
      onClick={() => onOpen(agent.id)}
      className="group absolute z-10 flex w-[5rem] flex-col items-center rounded-xl p-1 text-center focus-visible:outline-2 focus-visible:outline-brand-500 sm:w-28"
      // Centre the avatar (not the whole label block) on the point; 4px = the button's padding.
      style={{ left: `${x}%`, top: `${y}%`, translate: `-50% calc(var(${hub ? "--hub" : "--node"}) / -2 - 4px)` }}
      aria-label={`${agent.persona}, ${agent.role}: ${said}`}
    >
      <span className="relative transition-transform group-hover:scale-105">
        <AgentAvatar agent={agent} size={hub ? "var(--hub)" : "var(--node)"} status={state} />
        {/*
          Both statuses sit on the avatar's ring (the persona art keeps its own props at
          the bottom right), so they never collide with labels or neighbours:
          connection at 11 o'clock, activity at 1 o'clock. Each icon's centre is on the
          ring; a waiting count grows outwards to the right.
        */}
        <span
          className="absolute rounded-full bg-surface p-0.5 shadow-sm"
          style={{ left: "14.6%", top: "14.6%", translate: "-50% -50%" }}
        >
          <StatusIcon state={connection} size="sm" />
        </span>
        {activity && (
          <span
            className="absolute rounded-full bg-surface p-0.5 shadow-sm"
            style={{ left: "calc(85.4% - 12px)", top: "14.6%", translate: "0 -50%" }}
          >
            <StatusIcon state={activity} count={agent.waitingConfirmations} size="sm" />
          </span>
        )}
      </span>
      <span className="mt-1.5 flex flex-col items-center rounded-md bg-surface/90 px-1.5 py-0.5">
        <span className={cn("font-bold leading-tight text-ink", hub ? "text-sm" : "text-xs sm:text-sm")}>{agent.persona}</span>
        <span className="hidden text-[11px] leading-tight text-slate-500 sm:block">{roleName}</span>
        <span className="hidden text-[10px] leading-tight text-slate-400 sm:block">{roleWhere}</span>
      </span>
    </button>
  );
}

function Feed({ feed, now, onOpen }) {
  return (
    <Card className="flex max-h-[600px] min-h-0 flex-col lg:absolute lg:inset-0 lg:max-h-none">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">What&apos;s happening now</h2>
        <span className="text-xs text-slate-400">every 5 s</span>
      </div>
      {!feed.length ? (
        <p className="px-4 py-6 text-sm text-slate-500">
          No activity yet. Portals report here once they are connected and send activity (or NEXUS runs an agent).
        </p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto">
          {feed.map((a) => (
            <li key={`${a.agentId}:${a.id}`}>
              <button type="button" onClick={() => onOpen(a.agentId)} className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-slate-50">
                <AgentAvatar src={a.avatar} name={a.persona} size={28} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-ink">{a.persona}</span>
                    <StatusIcon state={a.state} table={ACTIVITY_STATUS} size="sm" />
                    <span className="ml-auto shrink-0 text-slate-400">{ago(a.at, now)}</span>
                  </span>
                  <span className="mt-0.5 block text-sm text-slate-700">{a.title}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Drawer({ agent, now, onClose }) {
  const state = agent.connected ? agent.state : "offline";
  const { connection, activity } = agentStatuses(agent);
  const isNexus = agent.id === "nexus";
  const t = agent.today || {};
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`${agent.persona} details`}>
      <button type="button" aria-label="Close" className="absolute inset-0 bg-navy-900/40" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-md flex-col overflow-y-auto bg-surface shadow-2xl">
        <div className="flex items-start gap-4 border-b border-slate-100 p-5">
          <AgentAvatar agent={agent} size={64} status={state} pulse={false} />
          <div className="min-w-0 flex-1">
            <p className="text-lg font-bold text-ink">{agent.persona}</p>
            <p className="text-sm text-slate-500">{agent.role}</p>
            <p className="mt-0.5 text-xs text-slate-400">{agent.meaning}</p>
            {!isNexus && agent.owner && (
              <p className="mt-1 text-xs text-slate-600" title={agent.owner.email || undefined}>
                <span className="font-medium">Owner:</span> {agent.owner.name}
                {agent.backup ? <span className="text-slate-400"> · backup {agent.backup.name}</span> : null}
              </p>
            )}
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone={STATE_TONE[connection]}>{STATUS_LABEL[connection]}</Badge>
              {activity && <Badge tone={STATE_TONE[activity]}>{STATUS_LABEL[activity]}</Badge>}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-slate-100">
            <Icon name="close" className="size-4" />
          </button>
        </div>

        {!agent.connected ? (
          <div className="space-y-3 p-5 text-sm text-slate-600">
            <p>{agent.persona} ({agent.portal}) is not connected to IntelligenceOS yet, so NEXUS cannot see what it is doing.</p>
            <Button href={agent.connectUrl || "/connectors"} size="sm">
              <Icon name="plug" className="size-4" /> Connect {agent.portal}
            </Button>
          </div>
        ) : (
          <div className="space-y-5 p-5 text-sm">
            {state === "unreachable" && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
                {/^HTTP 4\d\d/.test(agent.pull?.error || "")
                  ? `${agent.portal} answered but refused the last activity check (${agent.pull.error}). The plugin can still be connected: this check reads ${agent.persona}'s activity, which needs its own permission. NEXUS tries again every minute.`
                  : `The last check could not reach ${agent.portal}${agent.pull?.error ? ` (${agent.pull.error})` : ""}. NEXUS tries again every minute.`}
              </p>
            )}
            {!isNexus && agent.activityScope === "own" && (
              <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">
                <p className="font-medium">Only one person&apos;s activity is shown.</p>
                <p className="mt-1">
                  NEXUS checks {agent.persona} as the account set in “Super memory runs as” for this plugin, and {agent.portal} only
                  lets that account see its own {agent.persona} activity. {agent.persona} can look idle here while other people are
                  using it.
                </p>
                <p className="mt-1">
                  To see everyone&apos;s activity, give that account a role with “System: view” in {agent.portal}, or set “Super
                  memory runs as” to a {agent.portal} admin under{" "}
                  <Link href="/connectors" className="font-medium underline">
                    Plugins
                  </Link>
                  .
                </p>
              </div>
            )}
            {!isNexus && agent.supportsActivity === false && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">
                {agent.agentActionsMissing ? (
                  <>
                    The key used for {agent.portal} does not give access to {agent.persona} (its manifest has no{" "}
                    {agent.persona.toLowerCase()}_* actions), so only pushed activity is shown. In {agent.portal}, give the key the
                    permission that covers {agent.persona}
                    {agent.id === "web_insight" ? <> (&ldquo;Executive overview&rdquo;)</> : null}, then re-sync it under{" "}
                    <Link href="/connectors" className="font-medium underline">
                      Plugins
                    </Link>
                    .
                  </>
                ) : (
                  <>
                    {agent.portal} does not list the {agent.persona.toLowerCase()}_activity action for this key yet, so only pushed
                    activity is shown. IntelligenceOS re-checks automatically every 10 minutes; if the portal was just updated, re-sync it
                    under{" "}
                    <Link href="/connectors" className="font-medium underline">
                      Plugins
                    </Link>
                    .
                  </>
                )}
                {agent.manifestSyncedAt && (
                  <span className="mt-1 block text-xs opacity-80">Last synced {new Date(agent.manifestSyncedAt).toLocaleString()}.</span>
                )}
              </p>
            )}

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Working on now</h3>
              {agent.workingNow?.length ? (
                <ul className="space-y-1.5">
                  {agent.workingNow.map((a) => (
                    <li key={a.id} className="flex items-center gap-2 text-slate-700">
                      <span className="size-2 shrink-0 animate-pulse rounded-full bg-emerald-500" /> {a.title}
                      <span className="ml-auto shrink-0 text-xs text-slate-400">{ago(a.startedAt || a.at, now)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500">Nothing in progress.</p>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Waiting for confirmation</h3>
              {agent.waitingConfirmations > 0 ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-slate-700">
                    {agent.waitingConfirmations} {isNexus ? "run" : "proposal"}
                    {agent.waitingConfirmations === 1 ? "" : "s"} waiting for a person
                    {!isNexus && agent.owner ? <span className="text-slate-500"> · Owner: {agent.owner.name}</span> : null}
                    {!isNexus && agent.waitingForOwner != null ? (
                      <span className="block text-xs text-slate-500">
                        {agent.waitingForOwner} raised by {agent.persona} for its owner
                        {agent.oldestWaitingAt ? ` · oldest from ${ago(agent.oldestWaitingAt, now)}` : ""}
                      </span>
                    ) : null}
                  </span>
                  {isNexus ? (
                    <Button href="/approvals?portal=intos" size="sm" variant="secondary">Review in Approvals</Button>
                  ) : (
                    <>
                      <Button href={`/approvals?portal=${encodeURIComponent(agent.projectId || "")}`} size="sm">
                        Review in Approvals
                      </Button>
                      {(agent.confirmUrl || agent.portalUrl) && (
                        <Button href={agent.confirmUrl || agent.portalUrl} target="_blank" rel="noopener noreferrer" size="sm" variant="secondary">
                          Open {agent.portal}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <p className="text-slate-500">Nothing waiting.</p>
              )}
            </section>

            {!isNexus && agent.missionHealth && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Standing missions</h3>
                <p className="text-slate-700">
                  {agent.missionHealth.lastDailyRunAt ? (
                    <>
                      Daily analysis last ran {ago(agent.missionHealth.lastDailyRunAt, now)}
                      {agent.missionHealth.lastDailyOk === false ? (
                        <span className="text-red-600"> — it failed</span>
                      ) : agent.missionHealth.lastDailyOk === true ? (
                        <span className="text-emerald-700"> — OK</span>
                      ) : null}
                      .
                    </>
                  ) : (
                    <span className="text-amber-700">The daily analysis has not run yet.</span>
                  )}
                  {agent.missionHealth.missionsEnabled != null && (
                    <span className="text-slate-500"> {agent.missionHealth.missionsEnabled} mission{agent.missionHealth.missionsEnabled === 1 ? "" : "s"} enabled.</span>
                  )}
                </p>
              </section>
            )}

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Today</h3>
              <dl className="grid grid-cols-5 gap-2 text-center">
                {[
                  ["Asks", t.asks],
                  ["Proposals", t.proposals],
                  ["Actions", t.actions],
                  [isNexus ? "Runs" : "Missions", t.missions],
                  ["Failures", t.failures],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-slate-50 px-1 py-2">
                    <dd className={cn("text-base font-bold", k === "Failures" && v ? "text-red-600" : "text-ink")}>{v ?? 0}</dd>
                    <dt className="text-[10px] text-slate-500">{k}</dt>
                  </div>
                ))}
              </dl>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Recent activity</h3>
              {agent.recent?.length ? (
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100">
                  {agent.recent.map((a) => (
                    <li key={a.id} className="flex items-start gap-2 px-3 py-2">
                      <Badge tone={ACT_TONE[a.state]} className="mt-0.5 px-1.5 py-0 text-[10px]">{ACT_LABEL[a.state]}</Badge>
                      <span className="min-w-0 flex-1 text-slate-700">
                        {a.title}
                        {a.count != null && <span className="text-slate-400"> · {a.count}</span>}
                      </span>
                      <span className="shrink-0 text-xs text-slate-400">{ago(a.at, now)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-500">No activity reported yet.</p>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Brain &amp; memory</h3>
              {agent.memory ? (
                <ul className="space-y-1 text-slate-600">
                  <li>{isNexus ? "Super memory built" : "NEXUS last read its memory"}: {ago(agent.memory.fetchedAt, now)}</li>
                  {!isNexus && <li>Portal memory built: {ago(agent.memory.portalBuiltAt, now)}</li>}
                </ul>
              ) : (
                <p className="text-slate-500">Not in the NEXUS super memory yet.</p>
              )}
            </section>

            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              {isNexus ? (
                <>
                  <Button href="/voice" size="sm"><Icon name="mic" className="size-4" /> Talk to NEXUS</Button>
                  <Button href="/runs" size="sm" variant="secondary">All runs</Button>
                </>
              ) : (
                <>
                  {agent.portalUrl && (
                    <Button href={agent.portalUrl} target="_blank" rel="noopener noreferrer" size="sm">Open {agent.portal}</Button>
                  )}
                  <Link href={`/connectors/projects/${agent.projectId}`} className="inline-flex h-8 items-center text-xs font-medium text-brand-600 hover:underline">
                    Plugin details
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
