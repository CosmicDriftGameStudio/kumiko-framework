// Feature-Toggles Showcase — two toggleable features that prove the two
// operator-visible gate points in one test:
//
//   1. Dispatcher-gate on the owner feature's handler (403 feature_disabled)
//   2. Hook-filter on a cross-feature r.hook({ allOf }) (skipped when hook-owner off)
//   3. A revocation handler (dispatchOnly + runsWhenFeatureOff) that a neighbouring feature's flow
//      still reaches while the owner feature is off
//
// The feature-toggles bundled-feature itself is loaded in the integration
// test so the canonical wiring (runtime accessor + effectiveFeatures
// callback + set-handler) is exercised as documentation, not just in the
// framework's own tests.

import { buildEntityTable, createEventStoreExecutor } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createBooleanField,
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  defineWriteHandler,
  type FeatureDefinition,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

// product — toggleable, default on. Owns the `product` entity and a
// create-handler. Wire-path: event-store executor → projection table →
// lifecycle pipeline (that's where the cross-feature hook below gets
// invoked from).
export const productEntity = createEntity({
  name: "product",
  table: "read_products",
  fields: {
    name: createTextField({
      personal: false,
      reason: "is_business_data",
      required: true,
      maxLength: 100,
    }),
    active: createBooleanField({ default: true }),
  },
});
export const productTable = buildEntityTable(productEntity);
const productCrud = createEventStoreExecutor(productTable, productEntity, {
  entityName: "product",
});

export function createProductFeature(): FeatureDefinition {
  return defineFeature("product", (r) => {
    r.systemScope();
    r.toggleable({ default: true });
    r.entity(productEntity);
    r.writeHandler(
      defineWriteHandler({
        name: "product:create",
        schema: z.object({ name: z.string().min(1).max(100) }),
        access: { roles: ["SystemAdmin"] },
        systemScope: true,
        handler: async (event, ctx) => {
          const db = ctx.systemDb.acknowledgeCrossTenant(
            "product catalog is system-wide, not tenant-scoped",
          );
          return productCrud.create(event.payload, event.user, db);
        },
      }),
    );
    // A revocation only removes access, so an off feature must not block the flow that calls it:
    // it passes the feature gate, and dispatchOnly keeps it off HTTP.
    r.writeHandler(
      defineWriteHandler({
        name: "revoke-all",
        schema: z.object({}),
        access: { roles: access.privileged },
        dispatchOnly: true,
        runsWhenFeatureOff: true,
        handler: async () => ({ isSuccess: true as const, data: { revoked: true } }),
      }),
    );
  });
}

export const PRODUCT_REVOKE_ALL = "product:write:revoke-all";

// offboarding — not toggleable. Its flow revokes product access as part of removing a member,
// whatever the tenant's tier says about product.
export function createOffboardingFeature(): FeatureDefinition {
  return defineFeature("offboarding", (r) => {
    r.systemScope();
    r.writeHandler(
      defineWriteHandler({
        name: "remove-member",
        schema: z.object({}),
        access: { roles: ["SystemAdmin"] },
        handler: async (event, ctx) => {
          const revoked = await ctx.dispatch.writeAs(
            createSystemUser(event.user.tenantId),
            PRODUCT_REVOKE_ALL,
            {},
          );
          return revoked.isSuccess ? { isSuccess: true as const, data: {} } : revoked;
        },
      }),
    );
  });
}

// product-audit — toggleable, default on. Registers a cross-feature
// r.hook({ allOf: "product" }) on product's postSave. When this feature is globally off,
// the hook is silently skipped; product's own write-handler keeps working.
// When product itself is off, the handler is gated before any write
// happens — the hook never has anything to react to.
export const productAuditEntity = createEntity({
  name: "product-audit",
  table: "read_product_audits",
  fields: {
    productName: createTextField({
      personal: false,
      reason: "is_business_data",
      required: true,
      maxLength: 100,
    }),
  },
});
export const productAuditTable = buildEntityTable(productAuditEntity);
const productAuditCrud = createEventStoreExecutor(productAuditTable, productAuditEntity, {
  entityName: "product-audit",
});

export function createProductAuditFeature(): FeatureDefinition {
  return defineFeature("product-audit", (r) => {
    r.systemScope();
    r.toggleable({ default: true });
    r.entity(productAuditEntity);

    r.hook({
      type: "postSave",
      target: { allOf: "product" },
      handler: async (result, ctx) => {
        if (result.kind !== "save" || !result.isNew) return;
        if (!ctx.systemDb) return;
        const name = (result.changes as Record<string, unknown>)["name"] as string | undefined;
        if (!name) return;
        const db = ctx.systemDb.acknowledgeCrossTenant(
          "audit sink is system-wide, mirrors the system-wide product catalog",
        );
        // Cross-feature audit sink is itself an r.entity projection — write it via
        // the executor (system actor, no human caller) so the row is event-backed
        // and survives a rebuild, not a direct method-form insert.
        await productAuditCrud.create(
          { productName: name },
          createSystemUser(SYSTEM_TENANT_ID),
          db,
        );
      },
    });
  });
}
