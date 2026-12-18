import Icon from "@/components/ui/Icon";
import { cn } from "@/components/ui/cn";

/**
 * Agent and activity states drawn as icons instead of words. The word is kept
 * as the tooltip and for screen readers, so nothing is lost — it just no longer
 * takes a line under every agent.
 */
export const AGENT_STATUS = {
  working: { icon: "refresh", label: "Working", tone: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300", spin: true },
  active: { icon: "sparkles", label: "Active (last 15 min)", tone: "bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-300" },
  waiting: { icon: "clock", label: "Waiting for you", tone: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300" },
  idle: { icon: "pause", label: "Idle", tone: "bg-slate-200 text-slate-600 dark:bg-white/15 dark:text-slate-100" },
  unreachable: { icon: "alert", label: "Unreachable", tone: "bg-red-100 text-red-600 dark:bg-red-500/20 dark:text-red-300" },
  offline: { icon: "plugOff", label: "Not connected", tone: "bg-slate-100 text-slate-500 dark:bg-white/10 dark:text-slate-400" },
  connected: { icon: "plug", label: "Connected", tone: "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300" },
};

/**
 * One network agent's two statuses. Connection: is the portal connected, and
 * did NEXUS reach it last time. Activity: what it is doing, known only while
 * the portal is reachable (null otherwise).
 */
export function agentStatuses(agent) {
  const connection = !agent?.connected || agent.state === "offline" ? "offline" : agent.state === "unreachable" ? "unreachable" : "connected";
  return { connection, activity: connection === "connected" ? agent.state || "idle" : null };
}

export const ACTIVITY_STATUS = {
  started: { icon: "refresh", label: "Working", tone: AGENT_STATUS.working.tone, spin: true },
  waiting: { icon: "clock", label: "Waiting", tone: AGENT_STATUS.waiting.tone },
  done: { icon: "check", label: "Done", tone: "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300" },
  failed: { icon: "alert", label: "Failed", tone: AGENT_STATUS.unreachable.tone },
};

/** "Waiting for you · 215" etc.: the full sentence behind an icon. */
export function statusText(state, count = 0, table = AGENT_STATUS) {
  const s = table[state] || table.idle || AGENT_STATUS.idle;
  return count > 0 ? `${s.label} · ${count} to confirm` : s.label;
}

/**
 * A round status chip: icon, plus the number waiting when there is one.
 * `table` picks the vocabulary (agent states or feed activity states).
 */
export default function StatusIcon({ state, count = 0, table = AGENT_STATUS, size = "md", className }) {
  const s = table[state] || AGENT_STATUS.idle;
  const text = statusText(state, count, table);
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-0.5 rounded-full font-semibold tabular-nums leading-none",
        size === "sm" ? "h-5 min-w-5 px-1 text-[10px]" : "h-6 min-w-6 px-1.5 text-[11px]",
        s.tone,
        className,
      )}
    >
      <Icon name={s.icon} className={cn(size === "sm" ? "size-3" : "size-3.5", s.spin && "animate-spin [animation-duration:2.5s] motion-reduce:animate-none")} />
      {count > 0 && <span>{count > 999 ? "999+" : count}</span>}
    </span>
  );
}

/**
 * The two things shown on every agent: whether NEXUS can reach it (left badge)
 * and what it is doing (right badge, only while it is reachable).
 */
export const STATUS_GROUPS = [
  { label: "Connection", states: ["connected", "unreachable", "offline"] },
  { label: "Activity", states: ["working", "waiting", "active", "idle"] },
];

/** Legend under the graph so the icons can be read at a glance. */
export function StatusLegend({ className }) {
  return (
    <div
      className={cn("flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-slate-500", className)}
      aria-label="Status icons"
      role="group"
    >
      {STATUS_GROUPS.map((g, gi) => (
        <div key={g.label} className={cn("flex flex-wrap items-center gap-x-4 gap-y-2", gi > 0 && "sm:border-l sm:border-slate-200 sm:pl-6")}>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{g.label}</span>
          <ul className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {g.states.map((k) => (
              <li key={k} className="inline-flex items-center gap-1.5">
                <StatusIcon state={k} size="sm" />
                {AGENT_STATUS[k].label}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
