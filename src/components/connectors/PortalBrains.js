"use client";

import { useEffect, useState } from "react";
import Badge from "@/components/ui/Badge";
import Button from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Alert, Spinner } from "@/components/ui/States";
import { api } from "./ProjectsSection";
import AgentAvatar from "@/components/agents/AgentAvatar";
import { getPortalAgent, portalAgentFor } from "@/lib/portals/portalAgents";

const VERDICT = {
  healthy: { tone: "success", label: "Healthy" },
  stale: { tone: "warning", label: "Stale" },
  building: { tone: "brand", label: "Building" },
  error: { tone: "danger", label: "Error" },
  no_brain: { tone: "neutral", label: "No brain" },
  unknown: { tone: "neutral", label: "Unknown" },
};

/** Admins: each connected portal agent's brain health + what its Automation Advisor recommends. */
export default function PortalBrains() {
  const [state, setState] = useState({ loading: true, error: "", health: null });
  const fetchHealth = () =>
    api("/api/connectors/projects/brain-health")
      .then((r) => setState({ loading: false, error: "", health: r.health }))
      .catch((e) => setState({ loading: false, error: e.message, health: null }));
  const load = () => {
    setState((s) => ({ ...s, loading: true, error: "" }));
    fetchHealth();
  };
  useEffect(() => {
    fetchHealth();
  }, []);
  const portals = state.health?.portals || [];
  return (
    <Card className="mt-6">
      <CardHeader
        title="Portal agent brains"
        description="Whether each portal's agent has a fresh picture of its data, and the automations that data calls for."
        action={<Button variant="secondary" size="sm" onClick={load} disabled={state.loading}>Check again</Button>}
      />
      <CardBody>
        {state.loading && <Spinner />}
        {state.error && <Alert tone="error">{state.error}</Alert>}
        {!state.loading && !state.error && !portals.length && (
          <p className="text-sm text-slate-500">No connected portal advertises an agent brain yet. Connect or re-sync the CRM, International and Career Services plugins.</p>
        )}
        <ul className="space-y-4">
          {portals.map((p) => {
            const v = VERDICT[p.verdict] || VERDICT.unknown;
            const persona = getPortalAgent(p.agentId) || portalAgentFor({ name: p.name });
            return (
              <li key={p.projectId} className="rounded-lg border border-slate-100 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 font-medium text-ink">
                    {persona && <AgentAvatar agent={persona} size={22} />}
                    {p.name}
                  </span>
                  <Badge tone={v.tone}>{v.label}</Badge>
                </div>
                <p className="mt-1 text-sm text-slate-600">{p.note}</p>
                {p.brain.high.length > 0 && (
                  <p className="mt-1 text-sm text-slate-600">Needs attention: {p.brain.high.join(" · ")}</p>
                )}
                {p.advice.available && (
                  <div className="mt-2 text-sm">
                    <span className="font-medium text-ink">{p.advice.open} automation{p.advice.open === 1 ? "" : "s"} recommended</span>
                    {p.advice.autoDraft === true && <span className="text-slate-500"> · drafted nightly</span>}
                    {p.advice.top.length > 0 && (
                      <ul className="mt-1 list-disc pl-5 text-slate-600">
                        {p.advice.top.map((r) => (
                          <li key={r.id}>
                            {r.title}
                            {r.evidence ? <span className="text-slate-400"> — {r.evidence}</span> : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}
