import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createConfigFeature } from "../../config/index.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createAuditFeature } from "../feature.ts";
import { AUDIT_FEATURE, AuditQueries } from "../web/constants.ts";

const TENANT_WITH_TIER = testTenantId(21);
const TENANT_WITHOUT_TIER = testTenantId(22);
const ALWAYS_ON_FEATURES = ["config", "user", "tenant"];

let stack: TestStack;
const adminWithTier = createTestUser({ id: 1, tenantId: TENANT_WITH_TIER, roles: ["Admin"] });
const adminWithoutTier = createTestUser({ id: 2, tenantId: TENANT_WITHOUT_TIER, roles: ["Admin"] });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuditFeature({ toggleable: { default: false } }),
    ],
    effectiveFeatures: (tenantId) =>
      new Set(
        tenantId === TENANT_WITH_TIER ? [...ALWAYS_ON_FEATURES, AUDIT_FEATURE] : ALWAYS_ON_FEATURES,
      ),
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("audit under a tier that excludes the feature", () => {
  test("the audit queries are rejected server-side for that tenant only", async () => {
    const without = await stack.http.query(AuditQueries.tokenAccess, {}, adminWithoutTier);
    expect(without.status).not.toBe(200);
    expect(((await without.json()) as { error?: { code?: string } }).error?.code).toBe(
      "feature_disabled",
    );
    expect((await stack.http.query(AuditQueries.tokenAccess, {}, adminWithTier)).status).toBe(200);
  });

  test("menu entries and screens are gone from the schema of that tenant only", async () => {
    const auditSchemaOf = async (user: typeof adminWithTier) => {
      const res = await stack.app.request("/api/schema", {
        headers: { Authorization: `Bearer ${await stack.jwt.sign(user)}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        features: Array<{ featureName: string; screens: unknown[]; navs?: unknown[] }>;
      };
      return body.features.find((f) => f.featureName === AUDIT_FEATURE);
    };
    const without = await auditSchemaOf(adminWithoutTier);
    expect(without?.screens ?? []).toEqual([]);
    expect(without?.navs ?? []).toEqual([]);
    const withTier = await auditSchemaOf(adminWithTier);
    expect(withTier?.screens.length).toBeGreaterThan(0);
    expect(withTier?.navs?.length).toBeGreaterThan(0);
  });
});
