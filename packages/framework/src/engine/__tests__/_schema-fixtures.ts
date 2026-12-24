import type { PlatformComponent } from "@cosmicdrift/kumiko-types/screen";
import type { AppSchema, FeatureSchema } from "../../ui-types/index.ts";
import { type BuildAppSchemaOptions, buildAppSchema } from "../build-app-schema.ts";
import { buildConfigFeatureSchema } from "../build-config-feature-schema.ts";
import { access, createSystemConfig, createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import type { EntityDefinition } from "../types/fields.ts";
import type { AccessRule } from "../types/handlers.ts";
import type { FeatureDefinition } from "../types/index.ts";
import { stubWrite } from "./boot-fixtures.ts";

export const ANY_USER = {
  openToAll: { reason: "test handler callable by any signed-in test user" },
} as const;

type FieldBag = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

// One cast for all entities whose fields carry no stance or deliberately invalid values.
export const looseEntity = (name: string, fields: FieldBag, rest: object = {}) =>
  ({ name, fields, ...rest }) as unknown as EntityDefinition;

export const component = (name: string): PlatformComponent => ({ react: { __component: name } });

export const appSchemaOf = (
  features: readonly FeatureDefinition[],
  options?: BuildAppSchemaOptions,
): AppSchema => buildAppSchema(createRegistry([...features]), options);

export function featureOf(app: AppSchema, name: string): FeatureSchema {
  const feature = app.features.find((candidate) => candidate.featureName === name);
  if (feature === undefined) throw new Error(`feature "${name}" is missing in the app schema`);
  return feature;
}

export const idsOf = (items: readonly { readonly id: string }[] | undefined) =>
  items?.map((item) => item.id);

/** A tenant key any tenant admin edits, and a system key only a SystemAdmin writes. */
export const maskedBilling = defineFeature("billing", (r) => {
  r.config({
    keys: {
      stripeKey: createTenantConfig("text", { mask: { title: "billing.stripe-key" } }),
      platformFee: createSystemConfig("number", {
        write: access.systemAdmin,
        mask: { title: "billing.platform-fee" },
      }),
    },
  });
});

/** buildConfigFeatureSchema treats secrets as mounted when "secrets:write:set" exists. */
export const secretsFeature = (
  setAccess: AccessRule = { roles: ["TenantAdmin", "Admin", "SystemAdmin"] },
) =>
  defineFeature("secrets", (r) => {
    r.writeHandler(stubWrite("set", { access: setAccess, data: null }));
  });

export const buildHub = (...features: FeatureDefinition[]) =>
  buildConfigFeatureSchema(createRegistry(features));
