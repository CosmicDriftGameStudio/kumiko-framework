// Broadcasts: the flow an operator console drives.
//
// Two operators and four calls per message. A host needs only `write`, `query` and a way to see why
// a call was refused, which any app dispatcher provides. This recipe's integration test runs
// `broadcastFlow` below against the real dispatcher and database.

export type BroadcastClient = {
  write: <T>(type: string, payload: unknown) => Promise<T>;
  query: <T>(type: string, payload: unknown) => Promise<T>;
  // The call must be refused; answers the message key of the reason.
  refused: (type: string, payload: unknown) => Promise<string>;
};

type Detail = { readonly version: number; readonly countNow: number; readonly state: string };

const STOP_REASON = "Falscher Termin im Text";

export async function broadcastFlow(author: BroadcastClient, approver: BroadcastClient) {
  // 1. The author writes the text. Nothing is sent before a second operator approves it.
  const { id } = await author.write<{ id: string }>("broadcasts:write:create", {
    subject: "Wartung am Samstag",
    text: "Von 6 bis 7 Uhr nicht erreichbar.",
    scope: "all",
    reach: "all-members",
  });
  const draft = await author.query<Detail>("broadcasts:query:detail", { id });
  await author.write("broadcasts:write:submit", { id, version: draft.version });

  // 2. The author cannot approve the own text; the refusal names the rule.
  const submitted = await author.query<Detail>("broadcasts:query:detail", { id });
  const authorRefusal = await author.refused("broadcasts:write:approve", {
    id,
    version: submitted.version,
    expectedCount: submitted.countNow,
  });

  // 3. The second operator approves the version and the recipient count they saw.
  const seen = await approver.query<Detail>("broadcasts:query:detail", { id });
  await approver.write("broadcasts:write:approve", {
    id,
    version: seen.version,
    expectedCount: seen.countNow,
  });
  const approved = await approver.query<Detail>("broadcasts:query:detail", { id });

  // 4. One press on stop catches everything still queued, in every tenant.
  await approver.write("broadcasts:write:stop", { id, reason: STOP_REASON });
  const stopped = await approver.query<Detail>("broadcasts:query:detail", { id });

  return {
    id,
    authorRefusal,
    recipientCount: seen.countNow,
    approvedState: approved.state,
    stoppedState: stopped.state,
  };
}
