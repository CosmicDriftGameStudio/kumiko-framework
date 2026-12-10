// Snapshots are rebuildable copies of the folded aggregate state and may hold decrypted values,
// so forget-subject must delete the snapshots of the streams that reached the subject.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { resetEventStore, setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createCryptoShreddingFeature } from "../feature.ts";

const FORGET = "crypto-shredding:write:forget-subject";
const CREATE = "forget-snapshot-probe:write:ticket:create";
const OWNER = "dddddddd-dddd-4ddd-8ddd-000000000003";

const ticketEntity = createEntity({
  name: "ticket",
  table: "read_forget_snapshot_tickets",
  fields: {
    ownerId: createTextField({ personal: "ref" }),
    code: createTextField({ personal: { of: "ownerId", whenAbsent: "tenant" }, find: "none" }),
  },
});

const probeFeature = defineFeature("forget-snapshot-probe", (r) => {
  r.entity(ticketEntity);
  r.crud(ticketEntity, {
    write: { access: { roles: ["DataProtectionOfficer"] } },
    read: { access: { roles: ["DataProtectionOfficer"] } },
  });
});

const dpoUser = {
  id: "cccccccc-cccc-4ccc-8ccc-000000000052",
  tenantId: testTenantId(52),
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
  await resetEventStore(stack, ["read_forget_snapshot_tickets"]);
  configurePiiSubjectKms(new InMemoryKmsAdapter());
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

async function snapshotCount(aggregateId: string): Promise<number> {
  const rows = await asRawClient(stack.db).unsafe(
    "SELECT 1 FROM kumiko_snapshots WHERE aggregate_id = $1",
    [aggregateId],
  );
  return rows.length;
}

describe("crypto-shredding :: forget-subject and snapshots", () => {
  test("deletes the snapshots of the subject's streams and keeps others", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { ownerId: OWNER, code: "snap-code" },
      dpoUser,
    );
    const other = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { ownerId: "dddddddd-dddd-4ddd-8ddd-000000000004", code: "other-code" },
      dpoUser,
    );
    for (const aggregateId of [id, other.id]) {
      await asRawClient(stack.db).unsafe(
        `INSERT INTO kumiko_snapshots (aggregate_id, tenant_id, aggregate_type, version, state)
         SELECT aggregate_id, tenant_id, aggregate_type, 1, '{"code":"plain"}'::jsonb
           FROM kumiko_events WHERE aggregate_id = $1 LIMIT 1`,
        [aggregateId],
      );
    }
    expect(await snapshotCount(id)).toBe(1);

    await stack.http.writeOk(
      FORGET,
      { subject: { kind: "user", userId: OWNER }, reason: "authority request (snapshots)" },
      dpoUser,
    );

    expect(await snapshotCount(id)).toBe(0);
    expect(await snapshotCount(other.id)).toBe(1);
  });
});
