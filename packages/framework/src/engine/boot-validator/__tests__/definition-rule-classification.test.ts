import { expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { defineFeature } from "../../define-feature.ts";
import { createDecimalField, createEntity, createNumberField } from "../../factories.ts";
import { from } from "../../ownership.ts";
import { assignableAppRolesFromUsages } from "../../role-assignment.ts";
import { violationOf } from "./_access-fixtures.ts";

const demo = (setup: (r: FeatureRegistrar) => void) => () => defineFeature("demo", setup);

const admin = { access: { roles: ["Admin"] } };
const crudAccess = { write: admin, read: admin };
const fields = { count: createNumberField({}) };
const CRUD_TAKES_A_NAMED_ENTITY =
  "r.crud(entity, options) takes an entity created with createEntity({ name, ... })";

test.each<[ruleId: string, messagePart: string, define: () => unknown]>([
  [
    // The second violation (nav/id-not-kebab) never surfaces: a definition stops at the first one.
    "feature/describe-twice",
    "r.describe() called twice",
    demo((r) => {
      r.describe("one");
      r.describe("two");
      r.nav({ id: "Bad_Id", label: "Home", screen: "demo:screen:home" });
    }),
  ],
  [
    "feature/dedupe-options-not-comparable",
    "dedupeOptions.nested must be a primitive",
    () => defineFeature("demo", () => undefined, { dedupeOptions: { nested: {} } }),
  ],
  [
    "feature/requires-needs-features",
    "r.requires() needs { features: string[] }",
    demo((r) => Reflect.apply(r.requires, r, [{ feature: ["other"] }])),
  ],
  [
    "registrar/options-object-required",
    "r.requires() takes one options object",
    // @ts-expect-error untyped JS callers pass strings
    demo((r) => r.requires("other")),
  ],
  [
    "registrar/options-object-required",
    CRUD_TAKES_A_NAMED_ENTITY,
    demo((r) =>
      Reflect.apply(r.crud, r, ["task", createEntity({ name: "task", fields }), crudAccess]),
    ),
  ],
  [
    "registrar/options-object-required",
    CRUD_TAKES_A_NAMED_ENTITY,
    demo((r) => Reflect.apply(r.crud, r, [{ fields }, crudAccess])),
  ],
  [
    "nav/id-not-kebab",
    'Nav id "Bad_Id" must be kebab-case',
    demo((r) => r.nav({ id: "Bad_Id", label: "Home", screen: "demo:screen:home" })),
  ],
  [
    "env-schema/declared-twice",
    "r.envSchema() called twice",
    demo((r) => {
      r.envSchema(z.object({}));
      r.envSchema(z.object({}));
    }),
  ],
  [
    "handler/access-missing",
    "requires an access rule",
    demo((r) => {
      const handler = async () => ({ isSuccess: true as const, data: null });
      // @ts-expect-error access is required
      r.writeHandler({ name: "task:close", schema: z.object({}), handler });
    }),
  ],
  [
    "probe/name-not-kebab",
    'name "Not Kebab" must be kebab-case',
    demo((r) =>
      r.probe({
        name: "Not Kebab",
        scope: "tenant",
        cost: "free",
        area: "probe.area",
        label: "probe.label",
        run: async () => ({ status: "ok", message: { key: "probe.ok" } }),
      }),
    ),
  ],
  [
    "webhook-event/name-not-kebab",
    "name must be kebab-case",
    demo((r) => {
      const description = "Something happened.";
      r.defineWebhookEvent({ name: "Not Kebab", description, payload: z.object({}), version: 1 });
    }),
  ],
  [
    "event/pii-stance-empty",
    "piiFields: {} is not a stance",
    demo((r) => r.defineEvent("ping", z.object({}), { piiFields: {} })),
  ],
  [
    "field/decimal-precision-scale-invalid",
    "createDecimalField: precision/scale must be integers",
    () => createDecimalField({ precision: 2, scale: 4 }),
  ],
  ["ownership/from-ref-without-colon", "no colon found", () => from("nocolon")],
  [
    "role/assignable-name-empty",
    "role name must not be empty",
    () => assignableAppRolesFromUsages([{ entityName: "" }]),
  ],
])("%s: %s", (ruleId, messagePart, define) => {
  const violation = violationOf(define);
  expect(violation.rule.id).toBe(ruleId);
  expect(violation.message).toContain(messagePart);
});
