"use client";

import { useEffect, useState } from "react";
import { Field, Select } from "@/components/ui/Field";

/**
 * Approver + backup pickers for an agent (ATLAS Agent Owner Standard). When an
 * approver is set, only they, the backup or an administrator can decide the
 * agent's waiting approvals, and they are notified when a run starts waiting.
 * Empty = today's rule (the agent's owner decides).
 */
export default function ApproverPicker({ approverId, backupApproverId, onChange, errors = {} }) {
  const [people, setPeople] = useState(null);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/users/people")
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error?.message || "Could not load people.");
        if (alive) setPeople(data.people || []);
      })
      .catch((err) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  const list = people || [];
  // Keep a saved id visible even if it is not in the list (deleted user, no database).
  const withSaved = (id) => (id && !list.some((p) => p.id === id) ? [{ id, name: `${id} (not found)`, email: null }, ...list] : list);
  const label = (p) => (p.email && p.email !== p.name ? `${p.name} · ${p.email}` : p.name);

  return (
    <div className="space-y-3">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Approver" htmlFor="approverId" error={errors.approverId}>
          <Select
            id="approverId"
            value={approverId || ""}
            disabled={!people && !loadError}
            invalid={!!errors.approverId}
            onChange={(e) => {
              const next = e.target.value || null;
              onChange({ approverId: next, backupApproverId: next && backupApproverId !== next ? backupApproverId || null : null });
            }}
          >
            <option value="">No approver — the owner decides</option>
            {withSaved(approverId).map((p) => (
              <option key={p.id} value={p.id}>
                {label(p)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Backup approver" htmlFor="backupApproverId" error={errors.backupApproverId}>
          <Select
            id="backupApproverId"
            value={backupApproverId || ""}
            disabled={!approverId}
            invalid={!!errors.backupApproverId}
            onChange={(e) => onChange({ approverId, backupApproverId: e.target.value || null })}
          >
            <option value="">No backup</option>
            {withSaved(backupApproverId)
              .filter((p) => p.id !== approverId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {label(p)}
                </option>
              ))}
          </Select>
        </Field>
      </div>
      <p className="text-xs text-slate-500">
        {approverId
          ? "Only the approver, the backup or an administrator can approve or reject this agent's actions. They are notified when a run is waiting."
          : "Without an approver, whoever owns the agent approves its actions."}
      </p>
      {loadError && <p className="text-xs text-red-600">{loadError}</p>}
    </div>
  );
}
