import { connection } from "next/server";
import AgentNetwork from "@/components/network/AgentNetwork";
import { buildNetwork } from "@/lib/activity/agentNetwork";
import { getPageActor } from "@/lib/context";

export const metadata = { title: "Agent Network" };

/** NEXUS in the centre, every ATLAS portal agent around it, live (docs/AGENT_ACTIVITY.md C5). */
export default async function NetworkPage() {
  await connection();
  const actor = await getPageActor();
  const network = await buildNetwork({ actor });
  return <AgentNetwork initial={network} />;
}
