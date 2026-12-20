"use client";

import { useMemo, useState } from "react";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { Field, Input, Select } from "@/components/ui/Field";
import Icon from "@/components/ui/Icon";
import PageHeader from "@/components/ui/PageHeader";
import { Alert, EmptyState, Spinner } from "@/components/ui/States";

async function api(path, options) {
  const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || "Request failed."), { fields: data?.error?.fields });
  return data;
}

const IST = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const IST_SHORT = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const whenShort = (iso) => (iso && Number.isFinite(Date.parse(iso)) ? IST_SHORT.format(new Date(iso)) : "—");
const when = (iso) => (iso && Number.isFinite(Date.parse(iso)) ? `${IST.format(new Date(iso))} IST` : "—");

const STATUS_TONE = { sent: "success", failed: "danger", blocked: "warning" };
const KIND_TONE = { agent: "brand", system: "neutral", external: "warning" };
const EMPTY_FILTERS = { portal: "", kind: "", status: "", from: "", to: "", q: "" };
const PAGE = 100;

const qs = (f, extra = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v !== "" && v != null) p.set(k, String(v));
  return p.toString();
};

function pushSummary(portals) {
  const takers = portals.filter((p) => p.supported);
  const okN = takers.filter((p) => p.push?.ok).length;
  return { takers: takers.length, okN };
}

/** One address in a recipient list, with its Block control. */
function Addr({ email, blocked, onBlock }) {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 ring-1 ring-inset ring-slate-200">
      {email}
      {blocked ? (
        <span title="On the block list" className="text-red-600">
          <Icon name="shield" className="size-3" />
        </span>
      ) : (
        <button type="button" onClick={() => onBlock(email)} className="rounded px-1 font-sans text-[10px] font-semibold text-red-600 hover:bg-red-50" title={`Block ${email} on every portal`}>
          Block
        </button>
      )}
    </span>
  );
}

function Recipients({ row, blockedSet, onBlock }) {
  const groups = [
    ["To", row.to],
    ["Cc", row.cc],
    ["Bcc", row.bcc],
  ].filter(([, l]) => l?.length);
  if (!groups.length) return <span className="text-xs text-slate-400">—</span>;
  return (
    <div className="space-y-1">
      {groups.map(([label, list]) => (
        <div key={label} className="flex flex-wrap items-center gap-1">
          <span className="w-7 shrink-0 text-[10px] font-semibold uppercase text-slate-400">{label}</span>
          {list.map((e) => (
            <Addr key={e} email={e} blocked={blockedSet.has(e)} onBlock={onBlock} />
          ))}
        </div>
      ))}
    </div>
  );
}

export default function EmailLog({ initialLog, initialBlocklist, portals }) {
  const [filters, setFilters] = useState({ ...EMPTY_FILTERS, from: initialLog.from, to: initialLog.to });
  const [applied, setApplied] = useState({ ...EMPTY_FILTERS, from: initialLog.from, to: initialLog.to });
  const [log, setLog] = useState(initialLog);
  const [loading, setLoading] = useState(false);
  const [blocklist, setBlocklist] = useState(initialBlocklist);
  const [message, setMessage] = useState(null);
  const [blockAsk, setBlockAsk] = useState(null); // { email, reason }
  const [removeAsk, setRemoveAsk] = useState(null); // email
  const [busy, setBusy] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newReason, setNewReason] = useState("");
  const [fieldError, setFieldError] = useState(null);

  const blockedSet = useMemo(() => new Set(blocklist.blocked.map((b) => b.email)), [blocklist]);
  const portalName = useMemo(() => Object.fromEntries(portals.map((p) => [p.id, p.name])), [portals]);
  const { takers, okN } = pushSummary(blocklist.portals);

  function say(tone, text) {
    setMessage({ tone, text });
  }

  function pushText(pushes) {
    if (!pushes?.length) return " No connected portal takes the block list yet.";
    const bad = pushes.filter((p) => !p.ok);
    if (!bad.length) return ` Sent to ${pushes.length} portal${pushes.length === 1 ? "" : "s"}.`;
    return ` Sent to ${pushes.length - bad.length} of ${pushes.length} portals — ${bad.map((p) => p.name).join(", ")} did not take it (see below).`;
  }

  async function load(f, { append = false } = {}) {
    setLoading(true);
    try {
      const d = await api(`/api/email-log?${qs(f, { limit: PAGE, offset: append ? log.rows.length : 0 })}`);
      setLog((cur) => ({ rows: append ? [...cur.rows, ...d.rows] : d.rows, total: d.total, from: d.from, to: d.to }));
      if (!append) {
        setApplied({ ...f, from: d.from, to: d.to });
        setFilters((cur) => ({ ...cur, from: d.from, to: d.to }));
      }
    } catch (err) {
      say("error", err.message);
    } finally {
      setLoading(false);
    }
  }

  async function addBlock(email, reason) {
    setBusy(true);
    setFieldError(null);
    try {
      const d = await api("/api/email-log/blocklist", { method: "POST", body: JSON.stringify({ email, reason }) });
      setBlocklist(d.status);
      say(d.added ? "success" : "info", d.added ? `${d.entry.email} is blocked on every portal.${pushText(d.pushes)}` : `${d.entry.email} was already on the block list.`);
      return true;
    } catch (err) {
      if (err.fields?.email) setFieldError(err.fields.email);
      say("error", err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove() {
    setBusy(true);
    try {
      const d = await api(`/api/email-log/blocklist?${qs({ email: removeAsk })}`, { method: "DELETE" });
      setBlocklist(d.status);
      say("success", `${removeAsk} can receive email again.${pushText(d.pushes)}`);
      setRemoveAsk(null);
    } catch (err) {
      say("error", err.message);
    } finally {
      setBusy(false);
    }
  }

  async function pushNow() {
    setBusy(true);
    try {
      const d = await api("/api/email-log/blocklist/push", { method: "POST" });
      setBlocklist(d.status);
      say(d.pushes.every((p) => p.ok) ? "success" : "warning", `Block list pushed.${pushText(d.pushes)}`);
    } catch (err) {
      say("error", err.message);
    } finally {
      setBusy(false);
    }
  }

  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex justify-end">
        <a
          href={`/api/email-log/export?${qs(applied)}`}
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

      <Card>
        <CardHeader title="Sent emails" description={`${log.total.toLocaleString("en-IN")} email${log.total === 1 ? "" : "s"} from ${log.from} to ${log.to} (IST)`} />
        <CardBody className="space-y-4">
          <form
            className="grid gap-3 sm:grid-cols-3 2xl:grid-cols-[repeat(5,minmax(0,1fr))_minmax(0,2fr)_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              load(filters);
            }}
          >
            <Field label="Portal" htmlFor="el-portal">
              <Select id="el-portal" value={filters.portal} onChange={set("portal")}>
                <option value="">All portals</option>
                {portals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Kind" htmlFor="el-kind">
              <Select id="el-kind" value={filters.kind} onChange={set("kind")}>
                <option value="">All kinds</option>
                <option value="agent">Agent</option>
                <option value="system">System</option>
                <option value="external">External</option>
              </Select>
            </Field>
            <Field label="Status" htmlFor="el-status">
              <Select id="el-status" value={filters.status} onChange={set("status")}>
                <option value="">All statuses</option>
                <option value="sent">Sent</option>
                <option value="failed">Failed</option>
                <option value="blocked">Blocked</option>
              </Select>
            </Field>
            <Field label="From" htmlFor="el-from">
              <Input id="el-from" type="date" value={filters.from} onChange={set("from")} />
            </Field>
            <Field label="To" htmlFor="el-to">
              <Input id="el-to" type="date" value={filters.to} onChange={set("to")} />
            </Field>
            <Field label="Recipient or subject" htmlFor="el-q">
              <Input id="el-q" type="search" placeholder="name@atlasuniversity.edu.in, “Offer letter”…" value={filters.q} onChange={set("q")} />
            </Field>
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={loading}>
                {loading ? <Spinner className="size-4 border-white/40 border-t-white" /> : <Icon name="search" className="size-4" />} Apply
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  const f = { ...EMPTY_FILTERS };
                  setFilters(f);
                  load(f);
                }}
              >
                Reset
              </Button>
            </div>
          </form>

          {log.rows.length === 0 ? (
            <EmptyState icon="mail" title="No emails in this range" description="Portals report each email they send to IntelligenceOS. Try a wider date range or clear the filters." />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[960px] text-left text-sm">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Time (IST)</th>
                    <th className="px-3 py-2">Portal</th>
                    <th className="px-3 py-2">Kind · Agent</th>
                    <th className="px-3 py-2">Subject</th>
                    <th className="px-3 py-2">Recipients</th>
                    <th className="px-3 py-2">Status · Blocked</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {log.rows.map((r) => (
                    <tr key={r.key} className="align-top">
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-600" title={when(r.at)}>{whenShort(r.at)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs font-medium text-ink">{portalName[r.projectId] || r.portal || r.projectId}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={KIND_TONE[r.kind] || "neutral"} className="capitalize">
                          {r.kind}
                        </Badge>
                        {r.agent && <div className="mt-1 text-[11px] font-semibold text-slate-600">{r.agent}</div>}
                      </td>
                      <td className="max-w-[240px] px-3 py-2.5 text-xs text-ink">
                        <div className="line-clamp-2" title={r.subject}>
                          {r.subject || <span className="text-slate-400">(no subject)</span>}
                        </div>
                        {r.from && <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400">from {r.from}</div>}
                      </td>
                      <td className="px-3 py-2.5">
                        <Recipients row={r} blockedSet={blockedSet} onBlock={(email) => setBlockAsk({ email, reason: "" })} />
                      </td>
                      <td className="w-[190px] px-3 py-2.5">
                        <Badge tone={STATUS_TONE[r.status] || "neutral"} className="capitalize">
                          {r.status}
                        </Badge>
                        {r.error && <div className="mt-1 text-[11px] text-red-600">{r.error}</div>}
                        {r.blocked.length > 0 && (
                          <div className="mt-1.5 flex flex-col items-start gap-1">
                            <span className="text-[10px] font-semibold uppercase text-slate-400">Blocked</span>
                            {r.blocked.map((e) => (
                              <span key={e} className="break-all rounded bg-red-50 px-1.5 py-0.5 font-mono text-[10px] text-red-700 ring-1 ring-inset ring-red-200">
                                {e}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {log.rows.length < log.total && (
            <div className="flex items-center justify-center gap-3 text-xs text-slate-500">
              Showing {log.rows.length.toLocaleString("en-IN")} of {log.total.toLocaleString("en-IN")}
              <Button size="sm" variant="secondary" onClick={() => load(applied, { append: true })} disabled={loading}>
                Load more
              </Button>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Blocked addresses"
          description="No portal sends any email to these addresses. The list is pushed to every connected portal that supports it on each change and on (re)connect."
          action={
            <Button variant="secondary" size="sm" onClick={pushNow} disabled={busy}>
              {busy ? <Spinner className="size-3.5" /> : <Icon name="refresh" className="size-3.5" />} Check portals & push
            </Button>
          }
        />
        <CardBody className="space-y-5">
          <form
            className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await addBlock(newEmail, newReason)) {
                setNewEmail("");
                setNewReason("");
              }
            }}
          >
            <Field label="Email address" htmlFor="bl-email" error={fieldError}>
              <Input id="bl-email" type="email" required placeholder="name@example.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} invalid={!!fieldError} />
            </Field>
            <Field label="Reason" htmlFor="bl-reason">
              <Input id="bl-reason" placeholder="Why this address must not get email" maxLength={300} value={newReason} onChange={(e) => setNewReason(e.target.value)} />
            </Field>
            <div className="flex items-end">
              <Button type="submit" variant="danger" disabled={busy}>
                <Icon name="shield" className="size-4" /> Block address
              </Button>
            </div>
          </form>

          {blocklist.blocked.length === 0 ? (
            <p className="text-sm text-slate-500">No address is blocked.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Address</th>
                    <th className="px-3 py-2">Reason</th>
                    <th className="px-3 py-2">Blocked by</th>
                    <th className="px-3 py-2">When</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {blocklist.blocked.map((b) => (
                    <tr key={b.email}>
                      <td className="px-3 py-2.5 font-mono text-xs text-ink">{b.email}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{b.reason || "—"}</td>
                      <td className="px-3 py-2.5 text-xs text-slate-600">{b.by === "system" ? <Badge>System</Badge> : b.by || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-600">{when(b.at)}</td>
                      <td className="px-3 py-2.5 text-right">
                        <Button size="sm" variant="ghost" onClick={() => setRemoveAsk(b.email)}>
                          <Icon name="trash" className="size-3.5" /> Remove
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Portals · {takers ? `${okN} of ${takers} in sync` : "none take the block list yet"}
            </h3>
            {blocklist.portals.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No portal is connected yet.</p>
            ) : (
              <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {blocklist.portals.map((p) => (
                  <li key={p.id} className="rounded-lg border border-slate-200 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-ink">{p.name}</span>
                      {!p.supported ? (
                        <Badge tone="warning">{p.check?.outcome === "unreachable" ? "Could not check" : "Update needed"}</Badge>
                      ) : !p.connected ? (
                        <Badge tone="warning">Not connected</Badge>
                      ) : !p.push ? (
                        <Badge tone="warning">Not pushed yet</Badge>
                      ) : p.push.ok ? (
                        <Badge tone="success">
                          <Icon name="check" className="size-3" /> In sync
                        </Badge>
                      ) : (
                        <Badge tone="danger">Push failed</Badge>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {!p.supported
                        ? p.check?.outcome === "unreachable"
                          ? `The hub could not reach this portal to check (last tried ${when(p.check.at)}). It retries every 30 minutes.`
                          : `The live version of this portal does not offer the block list yet — deploy its latest code. The hub re-checks every 30 minutes and pushes as soon as it does${p.check ? ` (last checked ${when(p.check.at)})` : ""}.`
                        : p.push
                          ? `${p.push.ok ? `${p.push.count ?? 0} address${p.push.count === 1 ? "" : "es"} · ` : ""}last push ${when(p.push.at)}`
                          : "Waiting for the first push."}
                    </p>
                    {p.push && !p.push.ok && p.push.error && <p className="mt-1 text-[11px] text-red-600">{p.push.error}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardBody>
      </Card>

      <ConfirmDialog
        open={!!blockAsk}
        title={`Block ${blockAsk?.email || ""}?`}
        confirmLabel="Block on every portal"
        busy={busy}
        onCancel={() => setBlockAsk(null)}
        onConfirm={async () => {
          if (await addBlock(blockAsk.email, blockAsk.reason)) setBlockAsk(null);
        }}
      >
        <p>No ATLAS portal will send any email to this address — agent, system or external — until it is removed from the block list.</p>
        <Field label="Reason" htmlFor="ask-reason" className="mt-3">
          <Input id="ask-reason" maxLength={300} placeholder="Why this address must not get email" value={blockAsk?.reason || ""} onChange={(e) => setBlockAsk((a) => ({ ...a, reason: e.target.value }))} />
        </Field>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!removeAsk}
        title={`Unblock ${removeAsk || ""}?`}
        confirmLabel="Remove from block list"
        busy={busy}
        onCancel={() => setRemoveAsk(null)}
        onConfirm={confirmRemove}
      >
        Every portal will be able to email this address again. The change is pushed to all connected portals at once.
      </ConfirmDialog>
    </div>
  );
}
