import { redirect } from "next/navigation";

/** The Email Log is a tab of the Plugins page; old links land there. */
export default function EmailLogPage() {
  redirect("/connectors#email-log");
}
