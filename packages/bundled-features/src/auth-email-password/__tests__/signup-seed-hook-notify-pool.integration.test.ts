// A notify from a hook on the membership of a signup runs inside the signup's transaction. While
// waiting signups hold the whole app pool it must not need a connection from it, or they block
// each other: it is deferred until after the commit, or uses the pool outside the transaction.

import { expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, HookPhases, type NotifyFn } from "@cosmicdrift/kumiko-framework/engine";
import { createBarrier, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { PASSWORD } from "../../__tests__/account-stage.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { TenantQueries } from "../../tenant/web/constants.ts";
import { answerOf, authStackForSuite, SIGNUP, unusedEmail } from "./auth-stage.ts";

const PARALLEL_SIGNUPS = 2;
type Welcome = {
  readonly type: string;
  readonly phase: (typeof HookPhases)[keyof typeof HookPhases];
  readonly immediate?: true;
};
let welcome: Welcome;
let allSignupsInHook: ReturnType<typeof createBarrier>;
const outcomes: string[] = [];

const welcomeHooks = defineFeature("signup-welcome-hook-test", (r) => {
  r.requires({ features: ["tenant", "delivery"] });
  for (const phase of [HookPhases.inTransaction, HookPhases.afterCommit]) {
    r.hook({
      type: "postSave",
      target: { allOf: "tenant-membership" },
      phase,
      handler: async ({ isNew, data }, context) => {
        if (!isNew || welcome.phase !== phase) return;
        if (phase === HookPhases.inTransaction) await allSignupsInHook.arrive();
        const notify = context.notify as NotifyFn;
        const { type, immediate } = welcome;
        // An immediate broadcast to the tenant would look for its members outside the transaction,
        // where the new membership is not visible yet, so it names the user.
        const to = immediate ? String(data["userId"]) : { tenant: String(data["tenantId"]) };
        const notification = { to, data: { title: type }, ...(immediate && { immediate }) };
        outcomes.push((await notify(type, notification)).kind);
      },
    });
  }
});

const { stack, post, signupToken } = authStackForSuite({
  mails: true,
  features: [createChannelInAppFeature(), welcomeHooks],
  auth: { signup: SIGNUP },
  delivery: { tenantUserIdsQuery: TenantQueries.resolveUserIds },
  dbPoolMax: PARALLEL_SIGNUPS,
  outsideTransactionPoolMax: PARALLEL_SIGNUPS,
});

test.each<[string, string, Welcome]>([
  [
    "in the transaction is deferred",
    "deferred",
    { type: "app:notify:signup-welcome", phase: HookPhases.inTransaction },
  ],
  [
    "in the transaction with `immediate` is sent at once",
    "dispatched",
    {
      type: "app:notify:signup-welcome-immediate",
      phase: HookPhases.inTransaction,
      immediate: true,
    },
  ],
  [
    "after the commit is not lost",
    "dispatched",
    { type: "app:notify:signup-welcome-after-commit", phase: HookPhases.afterCommit },
  ],
])("a notify %s, and parallel signups all deliver it", async (_label, outcome, sent) => {
  welcome = sent;
  outcomes.length = 0;
  allSignupsInHook = createBarrier({ expected: PARALLEL_SIGNUPS });
  const tokens: string[] = [];
  for (let signup = 0; signup < PARALLEL_SIGNUPS; signup++) {
    tokens.push(await signupToken(unusedEmail()));
  }

  const confirmed = await Promise.all(
    tokens.map(async (token) =>
      answerOf(await post("signup-confirm", { token, password: PASSWORD })),
    ),
  );

  expect(confirmed).toEqual(Array(PARALLEL_SIGNUPS).fill("200"));
  expect(outcomes).toEqual(Array(PARALLEL_SIGNUPS).fill(outcome));
  // Channels run in jobs, so the inbox fills later.
  await waitFor(async () => {
    const inbox = await selectMany(stack.db, inAppMessagesTable, { notificationType: sent.type });
    expect(inbox).toHaveLength(PARALLEL_SIGNUPS);
  });
});
