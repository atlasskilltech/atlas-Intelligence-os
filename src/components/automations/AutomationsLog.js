"use client";

import { Fragment, useMemo, useState } from "react";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Field, Input, Select } from "@/components/ui/Field";
import Icon from "@/components/ui/Icon";
import { Alert, EmptyState, Spinner } from "@/components/ui/States";

async function api(path, options) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || "Request failed.");
  return data;
}

const IST = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const IST_SHORT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const ok = (iso) => iso && Number.isFinite(Date.parse(iso));
const when = (iso) => (ok(iso) ? `${IST.format(new Date(iso))} IST` : "—");
const whenShort = (iso) => (ok(iso) ? IST_SHORT.format(new Date(iso)) : "—");

const STATE = {
  live: { label: "Live", tone: "success" },
  disabled: { label: "Disabled", tone: "neutral" },
  draft: { label: "Draft", tone: "warning" },
  deleted: { label: "Deleted", tone: "danger" },
};
const KIND_LABEL = { routine: "Routine", mission: "Mission", automation: "Workflow", workflow: "Workflow", watcher: "Watcher" };
const kindLabel = (k) => KIND_LABEL[k] || (k ? k[0].toUpperCase() + k.slice(1) : "Automation");
const CHANGE_LABEL = {
  "agent.created": "Created",
  "agent.updated": "Edited",
  "agent.activated": "Activated",
  "agent.deactivated": "Deactivated",
  "agent.deleted": "Deleted",
};
const EMPTY = { portal: "", state: "", kind: "", made: "", q: "" };

function Person({ p, fallback = "—" }) {
  if (!p) return <span className="text-slate-400">{fallback}</span>;
  return (
    <span className="block min-w-0">
      <span className="block truncate text-ink">{p.name || p.email}</span>
      {p.name && p.email && <span className="block truncate font-mono text-[10px] text-slate-400">{p.email}</span>}
    </span>
  );
}

function Row({ label, children }) {
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] gap-2 py-1 text-xs">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children ?? "—"}</dd>
    </div>
  );
}

const personText = (p) => (p ? [p.name, p.email && (p.name ? `(${p.email})` : p.email), p.role && `· ${p.role}`].filter(Boolean).join(" ") : null);

/** Every field we hold about one automation. */
function Details({ r }) {
  return (
    <div className="grid gap-x-8 gap-y-4 bg-slate-50/60 px-4 py-4 lg:grid-cols-3">
      <dl>
        <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Automation</h4>
        <Row label="Name">{r.name}</Row>
        <Row label="ID">
          <span className="font-mono">{r.id}</span>
        </Row>
        <Row label="Kind">{kindLabel(r.kind)}</Row>
        <Row label="State">{`${STATE[r.state].label}${r.status ? ` (portal says “${r.status}”)` : ""}`}</Row>
        <Row label="Made in">{r.source === "intos" ? "IntelligenceOS" : r.portal}</Row>
        <Row label="Portal · agent">{[r.portal, r.persona].filter(Boolean).join(" · ")}</Row>
        <Row label="Description">{r.description || null}</Row>
        <Row label="Trigger">{r.trigger || null}</Row>
        <Row label="Schedule">{r.scheduleText || null}</Row>
        {r.url && (
          <Row label="Open in portal">
            <a href={r.url} target="_blank" rel="noreferrer" className="font-medium text-brand-600 hover:underline">
              {r.url}
            </a>
          </Row>
        )}
      </dl>
      <dl>
        <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">People & dates</h4>
        <Row label="Created by">{personText(r.createdBy) || <span className="text-slate-400">Not reported by the portal</span>}</Row>
        <Row label="Created">
          {r.createdAt ? `${when(r.createdAt)}${r.createdAtSource === "event" ? " (from the portal's “created” event)" : ""}` : <span className="text-slate-400">Not reported by the portal</span>}
        </Row>
        <Row label="Owner">{personText(r.owner)}</Row>
        <Row label="Last updated by">{personText(r.updatedBy)}</Row>
        <Row label="Last updated">{r.updatedAt ? when(r.updatedAt) : null}</Row>
        <Row label="Last change seen">{r.lastChange ? `${CHANGE_LABEL[r.lastChange] || r.lastChange} · ${when(r.lastChangeAt)}${r.lastOrigin ? ` · from ${r.lastOrigin}` : ""}` : null}</Row>
        <Row label="Changes seen">{String(r.changes)}</Row>
        <Row label="First seen here">{r.firstSeenAt ? when(r.firstSeenAt) : null}</Row>
        {r.state === "deleted" && (
          <Row label="Deleted">{`${when(r.deletedAt)}${r.deletedVia === "snapshot" ? " (no longer in the portal's list)" : ""}`}</Row>
        )}
      </dl>
      <dl>
        <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Runs</h4>
        <Row label="Last run">{r.lastRunAt ? `${when(r.lastRunAt)}${r.lastStatus ? ` · ${r.lastStatus}` : ""}` : null}</Row>
        <Row label="Next run">{r.nextRunAt ? when(r.nextRunAt) : null}</Row>
        <Row label="Total runs (portal)">{r.runCount != null ? r.runCount.toLocaleString("en-IN") : null}</Row>
        <Row label="Failed runs (portal)">{r.failCount != null ? r.failCount.toLocaleString("en-IN") : null}</Row>
        <Row label="Runs reported here">{`${r.runsSeen}${r.failedRunsSeen ? ` (${r.failedRunsSeen} failed)` : ""}`}</Row>
        <Row label="Last error">{r.lastError ? <span className="text-red-600">{r.lastError}</span> : null}</Row>
        <Row label="Portal allows">
          {["activate", "deactivate", "run", "update", "delete"].filter((k) => r.capabilities?.[k]).join(", ") || null}
        </Row>
        {r.details &&
          Object.entries(r.details).map(([k, v]) => (
            <Row key={k} label={k}>
              {v}
            </Row>
          ))}
      </dl>
      {(r.recentRuns.length > 0 || r.recentChanges.length > 0) && (
        <div className="grid gap-4 lg:col-span-3 lg:grid-cols-2">
          {r.recentRuns.length > 0 && (
            <div>
              <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Recent runs</h4>
              <ul className="space-y-1 text-xs">
                {r.recentRuns.map((x, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="shrink-0 text-slate-500">{whenShort(x.at)}</span>
                    <Badge tone={/fail|error/i.test(x.status) ? "danger" : "success"}>{x.status || "done"}</Badge>
                    {x.manual && <Badge>Manual</Badge>}
                    <span className="min-w-0 truncate text-slate-600" title={x.error || x.summary}>
                      {x.error || x.summary}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {r.recentChanges.length > 0 && (
            <div>
              <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Recent changes</h4>
              <ul className="space-y-1 text-xs">
                {r.recentChanges.map((x, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="shrink-0 text-slate-500">{whenShort(x.at)}</span>
                    <span className="text-ink">{CHANGE_LABEL[x.event] || x.event}</span>
                    {x.origin && <span className="text-slate-400">from {x.origin}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Plugins → Automations (admins): every automation of every connected portal —
 * live, disabled, draft and deleted — with who made it and when, as reported.
 */
export default function AutomationsLog({ initial }) {
  const [data, setData] = useState(initial);
  const [filters, setFilters] = useState(EMPTY);
  const [open, setOpen] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const kinds = useMemo(() => [...new Set(data.rows.map((r) => r.kind).filter(Boolean))].sort(), [data.rows]);
  const counts = useMemo(() => {
    const c = { all: 0, live: 0, disabled: 0, draft: 0, deleted: 0 };
    for (const r of data.rows) if (!filters.portal || r.projectId === filters.portal) (c.all += 1), (c[r.state] += 1);
    return c;
  }, [data.rows, filters.portal]);

  const rows = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    return data.rows.filter((r) => {
      if (filters.portal && r.projectId !== filters.portal) return false;
      if (filters.state && r.state !== filters.state) return false;
      if (filters.kind && r.kind !== filters.kind) return false;
      if (filters.made === "intos" && r.source !== "intos") return false;
      if (filters.made === "portal" && r.source === "intos") return false;
      if (!q) return true;
      const hay = [r.name, r.id, r.description, r.portal, r.persona, r.scheduleText, r.trigger, r.status, ...[r.owner, r.createdBy, r.updatedBy].flatMap((p) => (p ? [p.name, p.email] : []))]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [data.rows, filters]);

  const missingCreator = data.rows.length > 0 && data.rows.every((r) => !r.createdBy && r.createdAtSource !== "portal");
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const toggle = (key) => setOpen((s) => {
    const n = new Set(s);
    n.has(key) ? n.delete(key) : n.add(key);
    return n;
  });

  async function refresh() {
    setBusy(true);
    setMessage(null);
    try {
      const d = await api("/api/automations", { method: "POST" });
      setData(d);
      const bad = d.refreshed.filter((p) => !p.ok);
      if (!d.refreshed.length) setMessage({ tone: "info", text: "No connected portal offers its automation list yet. Showing what the portals last reported." });
      else if (!bad.length) setMessage({ tone: "success", text: `Read ${d.refreshed.length} portal${d.refreshed.length === 1 ? "" : "s"} just now.` });
      else setMessage({ tone: "warning", text: `Read ${d.refreshed.length - bad.length} of ${d.refreshed.length} portals. ${bad.map((p) => `${p.name}: ${p.error}`).join(" ")}` });
    } catch (err) {
      setMessage({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const exportQs = new URLSearchParams(Object.entries({ portal: filters.portal, state: filters.state }).filter(([, v]) => v)).toString();

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-xs text-slate-500">As of {when(data.at)}</span>
        <Button variant="secondary" onClick={refresh} disabled={busy}>
          {busy ? <Spinner className="size-4" /> : <Icon name="refresh" className="size-4" />} Refresh from all portals
        </Button>
        <a
          href={`/api/automations/export${exportQs ? `?${exportQs}` : ""}`}
          download
          className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-surface px-4 text-sm font-medium text-ink ring-1 ring-inset ring-slate-200 transition-colors hover:bg-slate-50"
        >
          <Icon name="code" className="size-4" /> Export CSV
        </a>
      </div>

      {message && (
        <div className="relative">
          <Alert tone={message.tone}>{message.text}</Alert>
          <button type="button" aria-label="Dismiss" onClick={() => setMessage(null)} className="absolute right-2 top-2 rounded p-1 text-slate-500 hover:bg-black/5">
            <Icon name="close" className="size-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[["", "All", counts.all, "brand"], ...Object.entries(STATE).map(([k, v]) => [k, v.label, counts[k], v.tone])].map(([k, label, n]) => {
          const on = filters.state === k;
          return (
            <button
              key={label}
              type="button"
              onClick={() => setFilters((f) => ({ ...f, state: k }))}
              aria-pressed={on}
              className={`rounded-xl border px-4 py-3 text-left transition-colors ${on ? "border-brand-500 bg-brand-50" : "border-slate-200 bg-surface hover:bg-slate-50"}`}
            >
              <span className="block text-xs text-slate-500">{label}</span>
              <span className="block text-2xl font-semibold text-ink">{n.toLocaleString("en-IN")}</span>
            </button>
          );
        })}
      </div>

      <Card>
        <CardHeader
          title="Automations across portals"
          description={`${rows.length.toLocaleString("en-IN")} of ${data.rows.length.toLocaleString("en-IN")} automation${data.rows.length === 1 ? "" : "s"} · click a row for every detail`}
        />
        <CardBody className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3 2xl:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,2fr)_auto]">
            <Field label="Portal" htmlFor="au-portal">
              <Select id="au-portal" value={filters.portal} onChange={set("portal")}>
                <option value="">All portals</option>
                {data.portals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="State" htmlFor="au-state">
              <Select id="au-state" value={filters.state} onChange={set("state")}>
                <option value="">All states</option>
                {Object.entries(STATE).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Kind" htmlFor="au-kind">
              <Select id="au-kind" value={filters.kind} onChange={set("kind")}>
                <option value="">All kinds</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {kindLabel(k)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Made in" htmlFor="au-made">
              <Select id="au-made" value={filters.made} onChange={set("made")}>
                <option value="">Anywhere</option>
                <option value="portal">The portal</option>
                <option value="intos">IntelligenceOS</option>
              </Select>
            </Field>
            <Field label="Name, person or schedule" htmlFor="au-q">
              <Input id="au-q" type="search" placeholder="“Calls worth reviewing”, name@atlasuniversity.edu.in…" value={filters.q} onChange={set("q")} />
            </Field>
            <div className="flex items-end">
              <Button variant="ghost" onClick={() => setFilters(EMPTY)}>
                Reset
              </Button>
            </div>
          </div>

          {missingCreator && (
            <Alert tone="info">
              The portals don&apos;t report who created each automation or when yet, so those columns show the owner and the time IntelligenceOS first saw it. Once a portal adds
              <code className="mx-1">createdBy</code>/<code className="mx-1">createdAt</code> to its agent list (docs/AGENT_API_SPEC.md §2b.1), they appear here on the next refresh.
            </Alert>
          )}

          {rows.length === 0 ? (
            <EmptyState
              icon="bot"
              title={data.rows.length ? "No automation matches" : "No automations reported yet"}
              description={data.rows.length ? "Clear the filters to see every automation." : "Portals report their automations through two-way sync. Use “Refresh from all portals” to ask them now."}
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[1100px] text-left text-sm">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="w-6 px-2 py-2" />
                    <th className="px-3 py-2">Automation</th>
                    <th className="px-3 py-2">Portal</th>
                    <th className="px-3 py-2">State</th>
                    <th className="px-3 py-2">Created by · when (IST)</th>
                    <th className="px-3 py-2">Owner</th>
                    <th className="px-3 py-2">Last updated</th>
                    <th className="px-3 py-2">Schedule</th>
                    <th className="px-3 py-2">Last run · next</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const isOpen = open.has(r.key);
                    return (
                      <Fragment key={r.key}>
                        <tr className={`cursor-pointer align-top hover:bg-slate-50 ${r.state === "deleted" ? "opacity-70" : ""}`} onClick={() => toggle(r.key)}>
                          <td className="px-2 py-2.5 text-slate-400">
                            <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} details of ${r.name}`} onClick={(e) => (e.stopPropagation(), toggle(r.key))}>
                              <Icon name={isOpen ? "collapse" : "expand"} className="size-3.5" />
                            </button>
                          </td>
                          <td className="max-w-[260px] px-3 py-2.5">
                            <div className={`font-medium text-ink ${r.state === "deleted" ? "line-through" : ""}`}>{r.name}</div>
                            <div className="mt-1 flex flex-wrap gap-1">
                              <Badge>{kindLabel(r.kind)}</Badge>
                              {r.source === "intos" && <Badge tone="brand">Made in IntelligenceOS</Badge>}
                            </div>
                            {r.description && (
                              <div className="mt-1 line-clamp-2 text-[11px] text-slate-500" title={r.description}>
                                {r.description}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                            <div className="font-medium text-ink">{r.portal}</div>
                            {r.persona && <div className="text-[11px] font-semibold text-slate-500">{r.persona}</div>}
                          </td>
                          <td className="px-3 py-2.5">
                            <Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge>
                            {r.status && r.status.toLowerCase() !== r.state && r.status.toLowerCase() !== "active" && <div className="mt-1 text-[11px] text-slate-500">{r.status}</div>}
                            {r.state === "deleted" && <div className="mt-1 text-[11px] text-slate-500">{whenShort(r.deletedAt)}</div>}
                          </td>
                          <td className="max-w-[200px] px-3 py-2.5 text-xs">
                            <Person p={r.createdBy} fallback="Not reported" />
                            <div className="mt-0.5 text-[11px] text-slate-500" title={r.createdAt ? when(r.createdAt) : r.firstSeenAt ? `First seen by IntelligenceOS ${when(r.firstSeenAt)}` : ""}>
                              {r.createdAt ? whenShort(r.createdAt) : r.firstSeenAt ? `First seen ${whenShort(r.firstSeenAt)}` : "—"}
                            </div>
                          </td>
                          <td className="max-w-[180px] px-3 py-2.5 text-xs">
                            <Person p={r.owner} />
                          </td>
                          <td className="max-w-[180px] px-3 py-2.5 text-xs">
                            {r.updatedBy && <Person p={r.updatedBy} />}
                            <div className="text-[11px] text-slate-500" title={when(r.updatedAt)}>
                              {r.updatedAt ? whenShort(r.updatedAt) : "—"}
                              {r.lastChange && ` · ${CHANGE_LABEL[r.lastChange] || r.lastChange}`}
                            </div>
                          </td>
                          <td className="max-w-[180px] px-3 py-2.5 text-xs text-slate-600">{[r.trigger, r.scheduleText].filter(Boolean).join(" · ") || "—"}</td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                            <div className="text-slate-600" title={when(r.lastRunAt)}>
                              {whenShort(r.lastRunAt)}
                              {r.lastStatus && (
                                <Badge tone={/fail|error/i.test(r.lastStatus) ? "danger" : "neutral"} className="ml-1">
                                  {r.lastStatus}
                                </Badge>
                              )}
                            </div>
                            {r.nextRunAt && r.state === "live" && <div className="mt-0.5 text-[11px] text-slate-500">Next {whenShort(r.nextRunAt)}</div>}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr>
                            <td colSpan={9} className="p-0">
                              <Details r={r} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Portals" description="Where each portal's automation list comes from and when it last changed." />
        <CardBody>
          {data.portals.length === 0 ? (
            <p className="text-sm text-slate-500">No portal is connected yet.</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {data.portals.map((p) => (
                <li key={p.id} className="rounded-lg border border-slate-200 px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">
                      {p.name}
                      {p.persona && <span className="font-normal text-slate-500"> · {p.persona}</span>}
                    </span>
                    {!p.connected ? <Badge tone="warning">Not connected</Badge> : p.twoWay ? <Badge tone="success">Two-way sync</Badge> : p.canList ? <Badge>On refresh</Badge> : <Badge tone="warning">No agent list</Badge>}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {p.counts.live} live · {p.counts.disabled} disabled · {p.counts.draft} draft · {p.counts.deleted} deleted
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Last event {when(p.lastEventAt)} · full list {when(p.syncedAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
