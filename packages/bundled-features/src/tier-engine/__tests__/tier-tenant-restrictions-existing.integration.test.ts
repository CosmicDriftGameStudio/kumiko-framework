// A tier assignment stored before the binding existed (or written around it) must not keep the
// reserved tier's features: the resolver falls back to the default tier's set.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import {
  findTierResolverUsage,
  requireTierResolverPlugin,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { tierAssignmentEntity } from "../entity.ts";
import { createTierEngineFeature } from "../feature.ts";
import { TierEngineHandlers } from "../web/constants.ts";

const HOUSE_TENANT = testTenantId(7101);
const OTHER_TENANT = testTenantId(7102);
const tierMap = {
  free: { features: [], caps: {} },
  operator: { features: ["feat-operator"], caps: {} },
};

const unrestricted = createTierEngineFeature({ tierMap, defaultTier: "free" });
const restricted = createTierEngineFeature({
  tierMap,
  defaultTier: "free",
  tierTenantRestrictions: { operator: [HOUSE_TENANT] },
});

let stack: TestStack;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [createConfigFeature(), createTenantFeature(), unrestricted],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
  });
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafeCreateEntityTable(stack.db, tierAssignmentEntity);
  await unsafePushTables(stack.db, { configValuesTable });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("tierTenantRestrictions and assignments that already exist", () => {
  test("a foreign tenant holding the reserved tier gets the default tier's features, the house tenant keeps it", async () => {
    for (const [id, tenantId] of [
      [7101, HOUSE_TENANT],
      [7102, OTHER_TENANT],
    ] as const) {
      await stack.http.writeOk(
        TierEngineHandlers.setTenantTier,
        { tenantId, tier: "operator" },
        createTestUser({ id, tenantId, roles: ["SystemAdmin"] }),
      );
    }

    const usage = findTierResolverUsage([restricted]);
    if (!usage) throw new Error("tier-engine did not register a tier resolver plugin");
    const resolver = await requireTierResolverPlugin(usage).build({
      db: stack.db,
      registry: stack.registry,
    });

    expect(resolver(HOUSE_TENANT).has("feat-operator")).toBe(true);
    expect(resolver(OTHER_TENANT).has("feat-operator")).toBe(false);
  });
});
