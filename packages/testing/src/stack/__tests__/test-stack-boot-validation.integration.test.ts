// setupTestStack checks what is safe on a subset of an app's features, and with
// `validateBoot: "full"` everything the prod boot checks. Without it a broken access map or nav
// came through every test suite green and failed on the first real deploy.

import { expect, test } from "bun:test";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineEntityDetailHandler,
  defineFeature,
  from,
} from "@cosmicdrift/kumiko-framework/engine";
import type { WhereRule } from "@cosmicdrift/kumiko-framework/engine/types";
import * as z from "zod";
import { setupTestStack } from "../test-stack.ts";

// Bare `owner_id` inside the subquery binds to fwbootguard_shares, not to the outer memo table:
// the predicate is always true and grants every row.
const unqualifiedRule: WhereRule = {
  kind: "where",
  where: (user, { tableName, paramStart }) => ({
    sqlText:
      `${tableName}.id IN ` +
      `(SELECT memo_id FROM fwbootguard_shares WHERE owner_id = $${paramStart})`,
    params: [user.id],
  }),
};

const qualifiedRule: WhereRule = {
  kind: "where",
  where: (user, { tableName, paramStart }) => ({
    sqlText: `${tableName}.owner_id = $${paramStart}`,
    params: [user.id],
  }),
};

// A role and a claim that no mounted feature declares.
const undeclaredRefs = {
  Auditor: "all",
  Reviewer: from("claim:fwbootguardelsewhere:teamId", "ownerId"),
} as const;

const requiredText = createTextField({ personal: false, reason: "test_fixture", required: true });

type EntityAccess = Parameters<typeof createEntity>[0]["access"];

function memoFeature(name: string, access: EntityAccess, entityName = "memo") {
  const memo = createEntity({
    name: entityName,
    table: `${name}_memos`,
    fields: { ownerId: requiredText, title: requiredText },
    access,
  });
  return defineFeature(name, (r) => {
    r.entity(memo);
    r.queryHandler(defineEntityDetailHandler(entityName, memo, { access: { roles: ["Member"] } }));
  });
}

function navFeature(name: string, screen: string) {
  return defineFeature(name, (r) => {
    r.nav({ id: "home", label: `${name}:nav.home`, screen });
  });
}

const mailViewEntity = createEntity({
  name: "mail-view",
  table: "stack_boot_mail_views",
  fields: {
    note: createTextField({ personal: false, reason: "test_fixture", access: { read: ["Admin"] } }),
  },
});
const readRuleOnReadModel = defineFeature("mailbox", (r) => {
  r.defineEvent("mail-received", z.object({}), { piiFields: "none" });
  r.projection({
    name: "mail-view",
    source: "mail-view",
    table: buildEntityTable(mailViewEntity),
    entity: mailViewEntity,
    apply: { "mailbox:event:mail-received": async () => {} },
  });
});

const refEntityToUnmountedFeature = defineFeature("ledger", (r) => {
  r.queryHandler({
    name: "schedule:list",
    schema: z.object({}),
    access: { roles: ["Member"] },
    handler: async () => ({ rows: [], nextCursor: null }),
  });
  r.screen({
    id: "schedule-list",
    type: "projectionList",
    query: "ledger:query:schedule:list",
    columns: [{ field: "ownerId", refEntity: "owners:owner" }],
  });
});

const UNQUALIFIED = /references column "owner_id" unqualified inside a subquery/;

test.each([
  {
    broken: "an unqualified column in a read rule",
    feature: memoFeature("fwbootguard", { read: { Member: unqualifiedRule } }),
    says: [UNQUALIFIED, /entity "memo"\.access\.read/, /role "Member", feature: "fwbootguard"/],
  },
  {
    broken: "the same next to roles and claims it cannot know",
    feature: memoFeature("fwbootguard", { read: { ...undeclaredRefs, Member: unqualifiedRule } }),
    says: [UNQUALIFIED],
  },
  {
    broken: "a where rule on writes",
    feature: memoFeature("fwbootguard", {
      read: { Member: "all" },
      write: { Member: qualifiedRule },
    }),
    says: [/entity "memo"\.access\.write/, /feature: "fwbootguard"/],
  },
  {
    broken: "a field read rule on a read model",
    feature: readRuleOnReadModel,
    says: [/read-model entity "mail-view" field "note" has a read rule/],
  },
  {
    broken: "a nav entry to a screen missing in a mounted feature",
    feature: navFeature("navbroken", "navbroken:screen:missing"),
    says: [/Nav entry "home" references screen "navbroken:screen:missing"/],
  },
])("a stack refuses $broken", async ({ feature, says }) => {
  const setup = setupTestStack({ features: [feature] });
  for (const message of says) await expect(setup).rejects.toThrow(message);
});

// Roles, claims and refs of other features are facts about the whole app: a stack with a subset
// cannot judge them, and reporting them would be a false alarm.
test("a stack accepts a qualified read rule and what only the whole app can judge", async () => {
  const stack = await setupTestStack({
    features: [
      memoFeature("qualified", { read: { Member: qualifiedRule } }),
      memoFeature("undeclared", { read: { ...undeclaredRefs, Member: "all" } }, "other-memo"),
      navFeature("navsubset", "elsewhere:screen:dashboard"),
      refEntityToUnmountedFeature,
    ],
  });
  try {
    expect([...stack.registry.features.keys()]).toEqual([
      "qualified",
      "undeclared",
      "navsubset",
      "ledger",
    ]);
  } finally {
    await stack.cleanup();
  }
});

test('validateBoot "full" also refuses a refEntity into an unmounted feature', async () => {
  await expect(
    setupTestStack({ features: [refEntityToUnmountedFeature], validateBoot: "full" }),
  ).rejects.toThrow(/column "ownerId" \(refEntity\)/);
});
