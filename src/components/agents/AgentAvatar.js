import { cn } from "@/components/ui/cn";

/**
 * An ATLAS agent's persona avatar (public/agents/<name>.svg — approved art,
 * never redrawn), with an optional status ring:
 *   working → green, pulsing · waiting → amber · idle → grey
 *   unreachable → red · offline / not connected → greyed out avatar.
 */
export const STATUS_RING = {
  working: "ring-emerald-500",
  active: "ring-teal-400",
  waiting: "ring-amber-500",
  idle: "ring-slate-300",
  unreachable: "ring-red-500",
  offline: "ring-slate-200",
};

export const STATUS_LABEL = {
  working: "Working",
  active: "Active",
  waiting: "Waiting for you",
  idle: "Idle",
  unreachable: "Unreachable",
  offline: "Not connected",
  connected: "Connected",
};

export default function AgentAvatar({ agent, src, name, size = 40, status = null, pulse = true, className, title }) {
  const label = name || agent?.persona || agent?.name || "Agent";
  const file = src || agent?.avatar || `/agents/${String(label).toLowerCase()}.svg`;
  const dim = status === "offline";
  const px = typeof size === "number" ? size : undefined; // a CSS size ("var(--node)") also works
  return (
    <span
      className={cn("relative inline-grid shrink-0 place-items-center rounded-full", className)}
      style={{ width: size, height: size }}
      title={title}
    >
      {status === "working" && pulse && (
        <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-emerald-400/40 motion-reduce:hidden" />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element -- small static SVGs, no optimisation needed */}
      <img
        src={file}
        alt={label}
        width={px}
        height={px}
        className={cn(
          "relative rounded-full bg-surface object-cover",
          status && "ring-[3px] ring-offset-2 ring-offset-surface",
          status && STATUS_RING[status],
          dim && "opacity-40 grayscale",
        )}
        style={{ width: size, height: size }}
      />
    </span>
  );
}
