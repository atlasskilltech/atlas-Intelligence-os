// Owner rule (Dec 2026): a Super Admin is never copied on an agent email unless a
// person named them approver / backup. Seeded agents (owner = first admin, picked by
// role) mail the named approver/backup, else the Tech mailbox only.
import { test } from "node:test";
import assert from "node:assert/strict";

const m = await import("../src/lib/agents/agentMailRecipients.js");

const seeded = { seedKey: "nexus-network-watcher", ownerId: "u_1", seedOwnerId: "u_1" };
const heena = { id: "u_1", email: "heena.thakkar@atlasuniversity.edu.in" };
const owner = { id: "u_20", email: "owner@atlas.edu" };
const backup = { id: "u_30", email: "backup@atlas.edu" };

test("(a) seeded agent, nobody named → only the Tech mailbox, no super admin", () => {
  delete process.env.TECH_COPY_EMAIL;
  assert.deepEqual(m.seededAgentMailTo(seeded, null), ["tech@atlasuniversity.edu.in"]);
  process.env.TECH_COPY_EMAIL = "it-team@atlas.edu";
  assert.deepEqual(m.seededAgentMailTo(seeded, null), ["it-team@atlas.edu"]);
  delete process.env.TECH_COPY_EMAIL;
  // A legacy seed stored the admin as approver: dropped.
  assert.deepEqual(m.seededAgentMailTo({ seedKey: "x", ownerId: "u_1" }, { approver: heena, backup: null }), ["tech@atlasuniversity.edu.in"]);
});

test("(b) approver + backup named by a person → exactly them", () => {
  assert.deepEqual(m.seededAgentMailTo(seeded, { approver: owner, backup }), ["owner@atlas.edu", "backup@atlas.edu"]);
});

test("(c) a super admin who is neither gets nothing; an ordinary agent is unchanged", () => {
  const to = m.seededAgentMailTo(seeded, { approver: heena, backup });
  assert.deepEqual(to, ["backup@atlas.edu"]);
  assert.ok(!to.includes(heena.email));
  assert.equal(m.seededAgentMailTo({ ownerId: "u_9" }, { approver: owner }), null, "person-created agent → owner as before");
});

test("approval emails: seed-assigned admin dropped, nobody left → Tech fallback", () => {
  const run = { seed: { key: "k", autoOwnerId: "u_1" } };
  assert.deepEqual(m.approvalEmailTargets(run, [{ id: "u_1" }]), { emailList: [], techFallback: true });
  assert.deepEqual(m.approvalEmailTargets(run, [{ id: "u_1" }, { id: "u_30" }]).emailList, [{ id: "u_30" }]);
  assert.deepEqual(m.approvalEmailTargets({}, [{ id: "u_1" }]), { emailList: [{ id: "u_1" }], techFallback: false });
});
