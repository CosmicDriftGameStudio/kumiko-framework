// Event-only aggregates have no entity row, so archiveAndDeleteTenantRows cannot find them: the
// helper reads their stream ids from the event log. Driven through the real destruction sweep,
// because the app-data stage is what grants the escape hatch the helper declares.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  defineFeature,
  EXT_TENANT_DATA,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append, eventsTable, isStreamArchived } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { archiveTenantStreamsOfTypes } from "../../shared/index.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { createTenantLifecycleFeature } from "../feature.ts";
import { driveDestructionToCompletion, seedDestroyingTenant } from "../testing.ts";

const STREAM_ONLY_TYPE = "stream-only-probe";
const OTHER_TYPE = "other-stream-only-probe";

type HookRun = { readonly first: readonly string[]; readonly second: readonly string[] };
const hookRuns: HookRun[] = [];
let emptyListResult: readonly string[] | undefined;

const ARCHIVE_REASON = "test: archives streams that have no entity row";

const probeFeature = defineFeature("stream-only-probe", (r) => {
  r.requires({ features: ["tenant-lifecycle"] });
  r.applyExtension({
    name: EXT_TENANT_DATA,
    entity: "stream-only-probe",
    escapeHatch: { reason: ARCHIVE_REASON },
    destroy: async (ctx) => {
      const first = await archiveTenantStreamsOfTypes(ctx, [STREAM_ONLY_TYPE], ARCHIVE_REASON);
      const second = await archiveTenantStreamsOfTypes(ctx, [STREAM_ONLY_TYPE], ARCHIVE_REASON);
      emptyListResult = await archiveTenantStreamsOfTypes(ctx, [], ARCHIVE_REASON);
      hookRuns.push({ first, second });
    },
  });
});

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      probeFeature,
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  hookRuns.length = 0;
  emptyListResult = undefined;
  await resetTestTables(stack.db, [tenantTable, tenantMembershipsTable, eventsTable]);
});

async function createTenant(key: string): Promise<TenantId> {
  const created = await stack.http.writeOk<{ id: string }>(
    TenantHandlers.create,
    { key, name: `Tenant ${key}` },
    TestUsers.systemAdmin,
  );
  return created.id as TenantId;
}

async function seedStream(tenantId: TenantId, aggregateType: string): Promise<string> {
  const aggregateId = crypto.randomUUID();
  for (const expectedVersion of [0, 1]) {
    await append(stack.db, {
      aggregateId,
      aggregateType,
      tenantId,
      expectedVersion,
      type: "stream-only-probe:event:logged",
      payload: { step: expectedVersion },
      metadata: { userId: "system", requestId: `test:stream-only:${aggregateId}` },
    });
  }
  return aggregateId;
}

describe("archiveTenantStreamsOfTypes", () => {
  test("archives the streams of the destroyed tenant only, once per stream, and a rerun is harmless", async () => {
    const doomed = await createTenant("doomed");
    const survivor = await createTenant("survivor");
    const doomedStream = await seedStream(doomed, STREAM_ONLY_TYPE);
    const doomedOtherType = await seedStream(doomed, OTHER_TYPE);
    const survivorStream = await seedStream(survivor, STREAM_ONLY_TYPE);

    await seedDestroyingTenant(stack, doomed);
    expect(await driveDestructionToCompletion(stack, stack.db, doomed)).toBe("destroyed");

    expect(hookRuns.length).toBeGreaterThan(0);
    for (const run of hookRuns) {
      expect(run.first).toEqual([doomedStream]);
      expect(run.second).toEqual(run.first);
    }
    expect(emptyListResult).toEqual([]);
    expect(await isStreamArchived(stack.db, doomed, doomedStream)).toBe(true);
    expect(await isStreamArchived(stack.db, doomed, doomedOtherType)).toBe(false);
    expect(await isStreamArchived(stack.db, survivor, survivorStream)).toBe(false);
  });
});
