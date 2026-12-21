"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import Icon from "@/components/ui/Icon";
import { Alert, EmptyState, Spinner } from "@/components/ui/States";
import AutonomyPanel from "./AutonomyPanel";

export async function api(path, options) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || "Request failed."), { type: data?.error?.type, status: res.status });
  return data;
}

const IST = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const when = (iso) => (iso && Number.isFinite(Date.parse(iso)) ? IST.format(new Date(iso)) : "—");
const ago = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(m)) return "";
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};

export const CATEGORY = {
  note: "Add a note",
  task: "Create a task",
  reminder: "Reminder",
  assign: "Assign / reassign",
  update: "Update records",
  stage: "Change stage / status",
  message: "Send a message",
  payment: "Payment / fees",
  delete: "Delete",
  bulk: "Bulk change",
  config: "Settings / workflow",
  other: "Other change",
};
const STATUS = {
  running: { label: "Approved · running", tone: "brand" },
  done: { label: "Done", tone: "success" },
  partial: { label: "Partly done", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Rejected / cancelled", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
};
const VIA = { inbox: "in IntelligenceOS", email: "from the email link", policy: "automatically (autonomy policy)", learned: "automatically (declined before)", portal: "in the portal" };
const LIVE_EVERY_MS = 30_000;

function Who({ p }) {
  if (!p) return null;
  return <span title={p.email || ""}>{p.name || p.email}</span>;
}

/** One waiting item, with everything a person needs to decide it. */
function ItemCard({ x, selected, onSelect, onDecide, busy, focus }) {
  const ref = useRef(null);
  useEffect(() => {
    if (focus) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focus]);
  const isRun = x.source === "intelligenceos";
  return (
    <li ref={ref} className={`rounded-xl border bg-surface p-4 ${focus ? "border-brand-500 ring-2 ring-brand-200" : "border-slate-200"}`}>
      <div className="flex items-start gap-3">
        {!isRun && <input type="checkbox" aria-label={`Select ${x.title}`} className="mt-1 size-4 accent-brand-600" checked={selected} onChange={(e) => onSelect(x.key, e.target.checked)} />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-semibold text-ink">{x.portal}</span>
            {x.agentName && <span className="text-slate-500">· {x.agentName}</span>}
            <Badge tone={x.agentOriginated ? "brand" : "neutral"}>{x.agentOriginated ? "Prepared by the agent" : "Asked by a person"}</Badge>
            {!isRun && <Badge>{CATEGORY[x.category] || "Change"}</Badge>}
            {x.audience === "external" && <Badge tone="warning">Reaches people outside staff</Badge>}
            {x.count != null && <Badge>{x.count.toLocaleString("en-IN")} record{x.count === 1 ? "" : "s"}</Badge>}
            {x.reversible && <Badge tone="success">Can be undone</Badge>}
            <span className="ml-auto text-slate-500" title={when(x.createdAt)}>
              {ago(x.createdAt)}
              {x.expiresAt && ` · expires ${when(x.expiresAt)}`}
            </span>
          </div>
          <h3 className="mt-2 text-sm font-semibold text-ink">{x.title}</h3>
          {x.summary && <p className="mt-1 text-sm text-slate-600">{x.summary}</p>}
          {x.evidence && (
            <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-700">Why: </span>
              {x.evidence}
            </p>
          )}
          {x.preview?.changes?.length > 0 && (
            <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-2.5 py-1.5">Record</th>
                    <th className="px-2.5 py-1.5">Field</th>
                    <th className="px-2.5 py-1.5">Now</th>
                    <th className="px-2.5 py-1.5">After</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {x.preview.changes.map((c, i) => (
                    <tr key={i}>
                      <td className="px-2.5 py-1.5 text-ink">{c.record || "—"}</td>
                      <td className="px-2.5 py-1.5 text-slate-600">{c.field || "—"}</td>
                      <td className="px-2.5 py-1.5 text-slate-500 line-through decoration-slate-300">{c.from || "—"}</td>
                      <td className="px-2.5 py-1.5 font-medium text-ink">{c.to || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {x.preview?.lines?.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-600">
              {x.preview.lines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => onDecide([x], "approve")} disabled={busy}>
              <Icon name="check" className="size-3.5" /> Approve
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onDecide([x], "reject")} disabled={busy}>
              <Icon name="close" className="size-3.5" /> Reject
            </Button>
            {x.url && (
              <a href={x.url} target={isRun ? undefined : "_blank"} rel="noreferrer" className="text-xs font-medium text-brand-600 hover:underline">
                {isRun ? "Open the run" : `Open in ${x.portal}`}
              </a>
            )}
            {x.requestedBy && (
              <span className="ml-auto text-[11px] text-slate-500">
                For <Who p={x.requestedBy} />
                {x.origin ? ` · via ${x.origin}` : ""}
              </span>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

function DecidedList({ rows }) {
  if (!rows.length) return <p className="text-sm text-slate-500">Nothing decided yet.</p>;
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full min-w-[820px] text-left text-sm">
        <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2">When</th>
            <th className="px-3 py-2">Portal</th>
            <th className="px-3 py-2">Change</th>
            <th className="px-3 py-2">Outcome</th>
            <th className="px-3 py-2">Decided by</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((x) => {
            const st = STATUS[x.status] || { label: x.status, tone: "neutral" };
            return (
              <tr key={x.key} className="align-top">
                <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-600">{when(x.decision?.at || x.updatedAt || x.receivedAt)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                  <div className="font-medium text-ink">{x.portal}</div>
                  {x.agentName && <div className="text-[11px] text-slate-500">{x.agentName}</div>}
                </td>
                <td className="max-w-[340px] px-3 py-2.5 text-xs">
                  <div className="font-medium text-ink">{x.title}</div>
                  {x.result?.summary && <div className="mt-0.5 text-slate-500">{x.result.summary}</div>}
                  {x.result?.error && <div className="mt-0.5 text-red-600">{x.result.error}</div>}
                </td>
                <td className="px-3 py-2.5">
                  <Badge tone={st.tone}>{st.label}</Badge>
                  {x.resolvedElsewhere && <div className="mt-1 text-[11px] text-slate-500">Decided in the portal</div>}
                </td>
                <td className="px-3 py-2.5 text-xs text-slate-600">
                  {x.decision ? (
                    <>
                      <Who p={x.decision.by} /> {x.decision.decision === "approve" ? "approved" : "rejected"} {VIA[x.decision.via] || ""}
                      {x.decision.note && <div className="mt-0.5 italic text-slate-500">“{x.decision.note}”</div>}
                    </>
                  ) : x.decidedBy ? (
                    <Who p={x.decidedBy} />
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PortalSettings({ portals, onSaved }) {
  const [drafts, setDrafts] = useState(() => Object.fromEntries(portals.map((p) => [p.id, (p.notify || []).join(", ")])));
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  async function save(p) {
    setBusy(p.id);
    setMsg(null);
    try {
      await api("/api/approvals/settings", { method: "PUT", body: JSON.stringify({ projectId: p.id, notify: drafts[p.id] }) });
      setMsg({ tone: "success", text: `Approvers for ${p.name} saved.` });
      onSaved();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="space-y-3">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <ul className="grid gap-3 lg:grid-cols-2">
        {portals.map((p) => (
          <li key={p.id} className="rounded-xl border border-slate-200 bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-ink">
                {p.name}
                {p.persona && <span className="font-normal text-slate-500"> · {p.persona}</span>}
              </span>
              {p.supported ? <Badge tone="success">Sends its proposals here</Badge> : <Badge tone="warning">Portal update needed</Badge>}
            </div>
            {!p.supported && <p className="mt-1 text-xs text-slate-500">This portal does not offer list / approve / reject of its agent&apos;s proposals yet (docs/AGENT_API_SPEC.md §2d). Its items are still decided inside the portal.</p>}
            <form
              className="mt-3 flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                save(p);
              }}
            >
              <Field label="Email these approvers when the agent proposes a change" htmlFor={`ap-${p.id}`} className="min-w-0 flex-1">
                <Input id={`ap-${p.id}`} placeholder="name@atlasuniversity.edu.in, …" value={drafts[p.id] || ""} onChange={(e) => setDrafts((d) => ({ ...d, [p.id]: e.target.value }))} />
              </Field>
              <Button type="submit" variant="secondary" disabled={busy === p.id}>
                {busy === p.id ? <Spinner className="size-4" /> : "Save"}
              </Button>
            </form>
            <p className="mt-1.5 text-[11px] text-slate-500">They see this portal&apos;s items in their inbox too. The portal still decides who may approve.</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** IntelligenceOS → Approvals: everything any agent is waiting on a person for. */
export default function ApprovalsInbox({ initial, isAdmin, focusKey = "", initialTab = "waiting", initialPortal = "" }) {
  const [data, setData] = useState(initial);
  const [tab, setTab] = useState(initialTab);
  const [portal, setPortal] = useState(initialPortal);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(() => new Set());
  const [ask, setAsk] = useState(null); // { items, decision }
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const quiet = useRef(false);
  useEffect(() => {
    quiet.current = busy || !!ask;
  }, [busy, ask]);
  const reload = () => api("/api/approvals").then(setData).catch(() => {});
  useEffect(() => {
    const tick = () => {
      if (!document.hidden && !quiet.current) reload();
    };
    const t = setInterval(tick, LIVE_EVERY_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  const match = (x) => (!portal || x.projectId === portal || (portal === "intos" && x.source === "intelligenceos")) && (!q || `${x.title} ${x.summary} ${x.agentName} ${x.portal}`.toLowerCase().includes(q.toLowerCase()));
  const items = useMemo(() => data.items.filter(match), [data.items, portal, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const decided = useMemo(() => data.decided.filter(match), [data.decided, portal, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = items.filter((x) => sel.has(x.key));

  async function refresh() {
    setBusy(true);
    setMessage(null);
    try {
      const d = await api("/api/approvals", { method: "POST" });
      setData(d);
      const bad = d.refreshed.filter((p) => !p.ok);
      setMessage(
        !d.refreshed.length
          ? { tone: "info", text: "No connected portal sends its proposals to IntelligenceOS yet. Showing what is stored." }
          : bad.length
            ? { tone: "warning", text: `Read ${d.refreshed.length - bad.length} of ${d.refreshed.length} portals. ${bad.map((p) => `${p.name}: ${p.error}`).join(" ")}` }
            : { tone: "success", text: `Read ${d.refreshed.length} portal${d.refreshed.length === 1 ? "" : "s"} just now.` },
      );
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    const { items: list, decision } = ask;
    setBusy(true);
    setMessage(null);
    const failed = [];
    let okN = 0;
    for (const x of list) {
      try {
        await api("/api/approvals/decide", { method: "POST", body: JSON.stringify({ key: x.key, decision, note }) });
        okN += 1;
      } catch (err) {
        failed.push(`${x.title}: ${err.message}`);
      }
    }
    setAsk(null);
    setNote("");
    setSel(new Set());
    await reload();
    setBusy(false);
    const verb = decision === "approve" ? "Approved" : "Rejected";
    setMessage(failed.length ? { tone: okN ? "warning" : "error", text: `${okN ? `${verb} ${okN}. ` : ""}Not done: ${failed.join(" · ")}` } : { tone: "success", text: `${verb} ${okN} item${okN === 1 ? "" : "s"}. ${decision === "approve" ? "The portal is carrying it out as you." : "The agent was told why."}` });
  }

  const tabs = [
    ["waiting", `Waiting (${data.items.length})`],
    ["decided", "Decided"],
    ...(isAdmin ? [["settings", "Approvers"], ["autonomy", "Autonomy"]] : []),
  ];

  return (
    <div className="w-full min-w-0 space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} type="button" onClick={() => setTab(id)} className={`rounded-md px-3 py-1.5 text-sm ${tab === id ? "bg-surface font-medium text-ink shadow-sm" : "text-slate-600 hover:text-ink"}`}>
              {label}
            </button>
          ))}
        </div>
        <span className="ml-auto text-xs text-slate-500">Updated {when(data.at)}</span>
        <Button variant="secondary" onClick={refresh} disabled={busy}>
          {busy ? <Spinner className="size-4" /> : <Icon name="refresh" className="size-4" />} Refresh from portals
        </Button>
      </div>

      {message && (
        <div className="relative">
          <Alert tone={message.tone}>{message.text}</Alert>
          <button type="button" aria-label="Dismiss" onClick={() => setMessage(null)} className="absolute right-2 top-2 rounded p-1 text-slate-500 hover:bg-black/5">
            <Icon name="close" className="size-3.5" />
          </button>
        </div>
      )}

      {(tab === "waiting" || tab === "decided") && (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Field label="Portal" htmlFor="ap-portal">
            <Select id="ap-portal" value={portal} onChange={(e) => setPortal(e.target.value)}>
              <option value="">All portals</option>
              <option value="intos">IntelligenceOS agents</option>
              {data.portals.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.waiting ? ` (${p.waiting})` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Search" htmlFor="ap-q">
            <Input id="ap-q" type="search" placeholder="What the change is, which agent…" value={q} onChange={(e) => setQ(e.target.value)} />
          </Field>
        </div>
      )}

      {tab === "waiting" && (
        <>
          {chosen.length > 0 && (
            <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm">
              <span className="font-medium text-brand-800">{chosen.length} selected</span>
              <Button size="sm" onClick={() => setAsk({ items: chosen, decision: "approve" })} disabled={busy}>
                Approve selected
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setAsk({ items: chosen, decision: "reject" })} disabled={busy}>
                Reject selected
              </Button>
              <button type="button" className="ml-auto text-xs text-slate-600 hover:underline" onClick={() => setSel(new Set())}>
                Clear
              </button>
            </div>
          )}
          {items.length === 0 ? (
            <EmptyState icon="check" title="Nothing is waiting for you" description="When an agent prepares a change that needs a person, it appears here first. Nothing is changed until someone approves it." />
          ) : (
            <>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <button type="button" className="hover:underline" onClick={() => setSel(new Set(items.filter((x) => x.source !== "intelligenceos").map((x) => x.key)))}>
                  Select all portal items
                </button>
              </div>
              <ul className="space-y-3">
                {items.map((x) => (
                  <ItemCard
                    key={x.key}
                    x={x}
                    focus={x.key === focusKey}
                    selected={sel.has(x.key)}
                    busy={busy}
                    onSelect={(k, on) => setSel((s) => {
                      const n = new Set(s);
                      on ? n.add(k) : n.delete(k);
                      return n;
                    })}
                    onDecide={(list, decision) => setAsk({ items: list, decision })}
                  />
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {tab === "decided" && (
        <Card>
          <CardHeader title="Recent decisions" description="Approved, rejected, expired and decided in the portal — the last 90 days." />
          <CardBody>
            <DecidedList rows={decided} />
          </CardBody>
        </Card>
      )}

      {tab === "settings" && isAdmin && (
        <Card>
          <CardHeader title="Approvers per portal" description="Who is emailed when a portal's agent prepares a change. The email links straight to the item here." />
          <CardBody>
            <PortalSettings portals={data.portals} onSaved={reload} />
          </CardBody>
        </Card>
      )}

      {tab === "autonomy" && isAdmin && (
        <Card>
          <CardHeader title="Autonomy per portal" description="How much each portal's agent may do without asking. The portal still checks every change against its own permissions." />
          <CardBody>
            <AutonomyPanel portals={data.portals} onSaved={reload} />
          </CardBody>
        </Card>
      )}

      <ConfirmDialog
        open={!!ask}
        title={ask ? `${ask.decision === "approve" ? "Approve" : "Reject"} ${ask.items.length === 1 ? `“${ask.items[0].title}”` : `${ask.items.length} changes`}?` : ""}
        confirmLabel={ask?.decision === "approve" ? "Approve" : "Reject"}
        tone={ask?.decision === "approve" ? "brand" : "danger"}
        busy={busy}
        onCancel={() => {
          setAsk(null);
          setNote("");
        }}
        onConfirm={run}
      >
        <p>
          {ask?.decision === "approve"
            ? "The portal carries it out now, as you — its own permissions and limits still apply."
            : "Nothing is changed. The agent is told it was rejected and why, so it does not propose the same thing again."}
        </p>
        <Field label={ask?.decision === "approve" ? "Note (optional)" : "Why? (the agent learns from this)"} htmlFor="ap-note" className="mt-3">
          <Textarea id="ap-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={ask?.decision === "approve" ? "" : "e.g. These leads are already being handled by the Mumbai team"} />
        </Field>
      </ConfirmDialog>
    </div>
  );
}
