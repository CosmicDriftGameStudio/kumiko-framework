// The probe entity's create and update handlers are gated; the tier comes from the assignment of
// the calling tenant.

import { expect, test } from "bun:test";
import {
  createEntity,
  createEntityExecutor,
  createSelectField,
  createTextField,
  defineEntityCreateHandler,
  defineEntityUpdateHandler,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { createCapCounterFeature } from "../../cap-counter/feature.ts";
import { withCapEnforcement } from "../../cap-counter/with-cap-enforcement.ts";
import { createTierOptionGate } from "../tier-option-gate.ts";
import { createTierResolver } from "../tier-resolver.ts";
import { tierStage } from "./tier-engine-stage.ts";

type Tier = "free" | "pro" | "enterprise";
type Caps = { readonly layouts: readonly string[] };

const CAPS: Readonly<Record<Tier, Caps>> = {
  free: { layouts: ["basic"] },
  pro: { layouts: ["basic", "wide"] },
  enterprise: { layouts: ["basic", "wide", "custom"] },
};
const capsForTier = (tier: Tier) => CAPS[tier];

const { resolveTier } = createTierResolver<Tier, Caps>({
  capsForTier,
  isTierName: (value): value is Tier => value in CAPS,
  defaultTier: "free",
});
const { withTierOptionGate } = createTierOptionGate<Tier, Caps>({
  tierOrder: ["free", "pro", "enterprise"],
  capsForTier,
  resolveTier,
});

const siteEntity = createEntity({
  name: "site",
  table: "gated_sites",
  fields: {
    name: createTextField({ personal: false, reason: "test_fixture" }),
    layout: createSelectField({ options: ["basic", "wide", "custom"] }),
  },
});
const { table: siteTable } = createEntityExecutor(siteEntity);

const layoutSpec = {
  field: "layout",
  options: ["basic", "wide", "custom"],
  isOptionAllowed: (option: string, caps: Caps) => caps.layouts.includes(option),
  code: "layout_not_in_tier",
  i18nKey: "tier.layout-not-in-tier",
  table: siteTable,
} as const;

const access = { access: { roles: ["TenantAdmin"] } } as const;

const countedCreate = withCapEnforcement(
  defineEntityCreateHandler("counted-site", siteEntity, access),
  () => ({
    capName: "gated-site-creates",
    periodStartIso: "2026-07-01T00:00:00Z",
    limit: 2,
    profile: "hardSlot",
    notify: () => undefined,
  }),
);
const siteFeature = defineFeature("gated-site", (r) => {
  r.entity(siteEntity);
  for (const handler of [
    defineEntityCreateHandler("site", siteEntity, access),
    defineEntityUpdateHandler("site", siteEntity, access),
    countedCreate,
  ]) {
    r.writeHandler(withTierOptionGate(handler, layoutSpec));
  }
});

const CREATE = "gated-site:write:site:create";
const UPDATE = "gated-site:write:site:update";
const COUNTED_CREATE = "gated-site:write:counted-site:create";

const { stack, grant } = tierStage(undefined, [createCapCounterFeature(), siteFeature]);
const writeOk = (type: string, payload: object, user = userOfNewTenant()) =>
  stack.http.writeOk<{ id: string }>(type, payload, user);
const writeErr = (type: string, payload: object, user = userOfNewTenant()) =>
  stack.http.writeErr(type, payload, user);

const refusalOf = (value: string, requiredTier: Tier) => ({
  httpStatus: 422,
  i18nKey: "tier.layout-not-in-tier",
  details: { reason: "layout_not_in_tier", field: "layout", value, requiredTier },
});

test("an option above the tier is refused and the tier it needs is named", async () => {
  const refusal = await writeErr(CREATE, { name: "a", layout: "wide" });
  expect(refusal).toMatchObject(refusalOf("wide", "pro"));
});

test("an option of the tier passes, and so does a site without one", async () => {
  await writeOk(CREATE, { name: "a", layout: "basic" });
  await writeOk(CREATE, { name: "b" });
});

test("after a downgrade a stored option may stay, but not change to a refused one", async () => {
  const admin = userOfNewTenant();
  await grant(admin.tenantId, "pro");
  const { id } = await writeOk(CREATE, { name: "a", layout: "wide" }, admin);
  await grant(admin.tenantId, "free");

  const renamed = { name: "renamed", layout: "wide" };
  await writeOk(UPDATE, { id, version: 1, changes: renamed }, admin);
  const refusal = await writeErr(UPDATE, { id, version: 2, changes: { layout: "custom" } }, admin);
  expect(refusal).toMatchObject(refusalOf("custom", "enterprise"));
  await writeOk(UPDATE, { id, version: 2, changes: { layout: "basic" } }, admin);
});

test("a handler that also counts against a cap obeys both rules", async () => {
  const admin = userOfNewTenant();
  const refusal = await writeErr(COUNTED_CREATE, { name: "a", layout: "wide" }, admin);
  expect(refusal).toMatchObject(refusalOf("wide", "pro"));

  await writeOk(COUNTED_CREATE, { name: "a", layout: "basic" }, admin);
  await writeOk(COUNTED_CREATE, { name: "b", layout: "basic" }, admin);
  const capped = await writeErr(COUNTED_CREATE, { name: "c", layout: "basic" }, admin);
  expect(capped.code).toBe("cap_exceeded");
});
