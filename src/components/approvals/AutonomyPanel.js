"use client";

import { useState } from "react";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { Field, Input } from "@/components/ui/Field";
import { Alert, Spinner } from "@/components/ui/States";
import { api } from "./ApprovalsInbox";

/** Mirrors src/lib/approvals/autonomy.js (the server enforces it; this only explains it). */
const LEVELS = [
  ["observe", "Observe", "The agent reports what it finds. Anything it prepares on its own is declined automatically, with a note."],
  ["propose", "Propose", "Every change waits for a person (the default)."],
  ["act", "Act within limits", "Small, internal changes that can be undone, in the kinds you allow below, are approved automatically. Everything else still waits for a person."],
];
const AUTO = [
  ["note", "Notes"],
  ["task", "Tasks"],
  ["reminder", "Reminders"],
  ["assign", "Assign owner"],
  ["update", "Field updates"],
];
const NEVER = "Messages, payments, stage changes, deletes, bulk changes, settings, anything that reaches students/applicants/vendors, anything that can't be undone, and anything a person asked for always wait for a person.";

const LEVEL_TONE = { observe: "neutral", propose: "brand", act: "success" };

function PortalPolicy({ p, onSaved }) {
  const [d, setD] = useState(() => ({ ...p.policy, categories: { ...p.policy.categories } }));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const dirty = JSON.stringify({ ...d, runAs: 0, updatedAt: 0, updatedBy: 0 }) !== JSON.stringify({ ...p.policy, runAs: 0, updatedAt: 0, updatedBy: 0 });

  async function save(next = d) {
    setBusy(true);
    setMsg(null);
    try {
      const { level, paused, categories, maxCount, dailyCap } = next;
      await api("/api/approvals/settings", { method: "PUT", body: JSON.stringify({ projectId: p.id, policy: { level, paused, categories, maxCount, dailyCap } }) });
      setMsg({ tone: "success", text: "Saved. It applies to the next proposals." });
      onSaved();
    } catch (err) {
      setMsg({ tone: "error", text: err.message });
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  const live = p.policy.level !== "propose" && !p.policy.paused;
  return (
    <li className="rounded-xl border border-slate-200 bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-ink">
          {p.name}
          {p.persona && <span className="font-normal text-slate-500"> · {p.persona}</span>}
        </span>
        <span className="flex items-center gap-1.5">
          {p.policy.paused ? <Badge tone="warning">Paused</Badge> : <Badge tone={LEVEL_TONE[p.policy.level]}>{LEVELS.find((l) => l[0] === p.policy.level)?.[1]}</Badge>}
          {!p.supported && <Badge tone="warning">Portal update needed</Badge>}
        </span>
      </div>
      {live && (
        <p className="mt-1 text-xs text-slate-500">
          Today: {p.today.approved} approved, {p.today.rejected} declined automatically
          {p.policy.runAs?.email ? ` · acts as ${p.policy.runAs.name || p.policy.runAs.email}` : ""}.
        </p>
      )}

      <fieldset className="mt-3 space-y-1.5">
        <legend className="sr-only">Autonomy level for {p.name}</legend>
        {LEVELS.map(([id, label, help]) => (
          <label key={id} className={`flex cursor-pointer gap-2 rounded-lg border px-3 py-2 text-sm ${d.level === id ? "border-brand-300 bg-brand-50" : "border-slate-200"}`}>
            <input type="radio" name={`lvl-${p.id}`} value={id} checked={d.level === id} onChange={() => setD((x) => ({ ...x, level: id }))} className="mt-0.5" />
            <span>
              <span className="font-medium text-ink">{label}</span>
              <span className="block text-xs text-slate-500">{help}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {d.level === "act" && (
        <div className="mt-3 space-y-3 rounded-lg bg-slate-50 p-3">
          <div>
            <p className="text-xs font-medium text-slate-700">Approve automatically</p>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5">
              {AUTO.map(([c, label]) => (
                <label key={c} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={d.categories[c] === "auto"} onChange={(e) => setD((x) => ({ ...x, categories: { ...x.categories, [c]: e.target.checked ? "auto" : "ask" } }))} />
                  {label}
                </label>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="At most records per change" htmlFor={`mc-${p.id}`}>
              <Input id={`mc-${p.id}`} type="number" min={1} max={50} value={d.maxCount} onChange={(e) => setD((x) => ({ ...x, maxCount: e.target.value }))} />
            </Field>
            <Field label="At most automatic approvals per day" htmlFor={`dc-${p.id}`}>
              <Input id={`dc-${p.id}`} type="number" min={0} max={200} value={d.dailyCap} onChange={(e) => setD((x) => ({ ...x, dailyCap: e.target.value }))} />
            </Field>
          </div>
          <p className="text-[11px] text-slate-500">{NEVER}</p>
        </div>
      )}

      {p.learning?.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-medium text-slate-700">What people decided (last 90 days)</p>
          <ul className="mt-1.5 divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
            {p.learning.map((k) => (
              <li key={k.kind} className="px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium text-ink" title={k.title}>
                    {k.title}
                  </span>
                  <span className="whitespace-nowrap text-emerald-700">{k.approved} approved</span>
                  <span className="whitespace-nowrap text-red-600">{k.rejected} declined</span>
                </div>
                {k.notes.length > 0 && <div className="mt-0.5 truncate italic text-slate-500">“{k.notes[0]}”</div>}
                {k.suggest && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 rounded bg-emerald-50 px-2 py-1 text-emerald-800">
                    <span className="flex-1">{k.suggest}</span>
                    <button type="button" className="font-medium underline" onClick={() => setD((x) => ({ ...x, level: "act", categories: { ...x.categories, [k.category]: "auto" } }))}>
                      Allow {k.category} changes
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-slate-500">When the agent prepares a change a person declined in the last 14 days, it is declined again automatically with that person&apos;s note.</p>
        </div>
      )}

      {msg && (
        <div className="mt-3">
          <Alert tone={msg.tone}>{msg.text}</Alert>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={busy || !dirty} onClick={() => (d.level === "propose" ? save() : setConfirm(true))}>
          {busy ? <Spinner className="size-4" /> : "Save"}
        </Button>
        {p.policy.level !== "propose" && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => save({ ...p.policy, paused: !p.policy.paused })}>
            {p.policy.paused ? "Resume" : "Pause now"}
          </Button>
        )}
        {p.policy.updatedBy?.email && <span className="ml-auto text-[11px] text-slate-500">Set by {p.policy.updatedBy.name || p.policy.updatedBy.email}</span>}
      </div>

      <ConfirmDialog
        open={confirm}
        title={`Let ${p.persona || "the agent"} ${d.level === "act" ? "act within limits" : "only observe"} in ${p.name}?`}
        confirmLabel="Switch on"
        busy={busy}
        onCancel={() => setConfirm(false)}
        onConfirm={() => save()}
      >
        <p>
          {d.level === "act"
            ? `Automatic approvals act as you: ${p.name} carries them out with your permissions, and each one is logged with "automatically (autonomy policy)". Approvers get a summary email each evening.`
            : "Changes the agent prepares on its own are declined automatically, as you, and the agent is told why. Changes a person asked for still wait for a person."}
        </p>
        <p className="mt-2 text-xs text-slate-500">You can pause it at any time.</p>
      </ConfirmDialog>
    </li>
  );
}

/** Approvals → Autonomy (admins): how much each portal's agent may do without asking. */
export default function AutonomyPanel({ portals, onSaved }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">Every portal starts at Propose. Automatic decisions act as the administrator who switches them on, are logged in Decided, and approvers get a summary each evening.</p>
      <ul className="grid gap-3 lg:grid-cols-2">
        {portals.map((p) => (
          <PortalPolicy key={`${p.id}:${p.policy?.updatedAt || ""}:${p.policy?.paused}`} p={p} onSaved={onSaved} />
        ))}
      </ul>
    </div>
  );
}
