// The forget nulls blind indexes in its own transaction, but the key lives until the eraser runs:
// a write inside that window recomputes the index. The eraser must null it again after the erase.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  configureBlindIndexKey,
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
} from "@cosmicdrift/kumiko-framework/crypto";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  drainEventConsumers,
  resetEventStore,
  setupTestStack,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import { SUBJECT_KEY_ERASER_CONSUMER_NAME } from "../constants.ts";
import { createCryptoShreddingFeature } from "../feature.ts";

const FORGET = "crypto-shredding:write:forget-subject";
const CREATE = "forget-bidx-window-probe:write:ticket:create";
const UPDATE = "forget-bidx-window-probe:write:ticket:update";
const LIST = "forget-bidx-window-probe:query:ticket:list";
const OWNER = "dddddddd-dddd-4ddd-8ddd-000000000002";

const ticketEntity = createEntity({
  name: "ticket",
  table: "read_forget_bidx_window_tickets",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    code: createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "exact" }),
  },
});

const probeFeature = defineFeature("forget-bidx-window-probe", (r) => {
  r.entity(ticketEntity);
  r.crud(ticketEntity, {
    write: { access: { roles: ["DataProtectionOfficer"] } },
    read: { access: { roles: ["DataProtectionOfficer"] } },
  });
});

const dpoUser = {
  id: "cccccccc-cccc-4ccc-8ccc-000000000051",
  tenantId: testTenantId(51),
  roles: ["DataProtectionOfficer"],
};

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [createCryptoShreddingFeature(), probeFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetEventStore(stack, ["read_forget_bidx_window_tickets"]);
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  configureBlindIndexKey(Buffer.alloc(32, 9).toString("base64"));
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
  resetBlindIndexKeyForTests();
});

async function idsWithCode(code: string): Promise<readonly unknown[]> {
  const page = await stack.http.queryOk<{ rows: readonly { id: unknown }[] }>(
    LIST,
    { filter: { field: "code", op: "eq", value: code } },
    dpoUser,
  );
  return page.rows.map((row) => row.id);
}

describe("crypto-shredding :: blind index of a write between forget and key erase", () => {
  test("is nulled again once the eraser has run", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { ownerId: OWNER, code: "first-code" },
      dpoUser,
    );
    await stack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId: OWNER }, reason: "authority request (bidx window)" },
      dpoUser,
    );
    await stack.http.writeOk(UPDATE, { id, version: 1, changes: { code: "late-code" } }, dpoUser);
    expect(await idsWithCode("late-code")).toEqual([id]);

    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);

    expect(await idsWithCode("late-code")).toEqual([]);
  });
});
