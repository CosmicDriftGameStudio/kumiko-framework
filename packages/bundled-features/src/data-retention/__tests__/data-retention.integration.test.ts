import { describe, expect, test } from "bun:test";
import { createDataRetentionFeature, tenantRetentionOverrideEntity } from "../feature.ts";
import { retentionSuite } from "./retention-stage.ts";

const { stack, as } = retentionSuite();

test("the feature boots with one retention override per tenant and entity", () => {
  const { name, entities } = createDataRetentionFeature();
  expect(name).toBe("data-retention");
  expect(stack.registry.getEntity("tenant-retention-override")).toMatchObject({
    name: "tenant-retention-override",
  });
  const unique = entities?.["tenant-retention-override"]?.indexes?.filter((i) => i.unique);
  expect(unique).toMatchObject([{ columns: ["tenantId", "entityName"] }]);
});

describe("policy-for", () => {
  const policyFor = ({ user }: ReturnType<typeof as>) =>
    stack.http.queryOk<{ entityName: string; policy: unknown; source: string }>(
      "data-retention:query:policy-for",
      { entityName: "session" },
      user,
    );
  const none = { entityName: "session", policy: null, source: "none" };
  const complete = { keepFor: "60d", strategy: "hardDelete", reference: "lastSeenAt" };

  test.each([
    ["no layer at all", undefined, none],
    ["a complete override", complete, { ...none, policy: complete, source: "override" }],
    [
      "an override without keepFor and nothing below it",
      { strategy: "hardDelete" },
      { ...none, source: "override-incomplete" },
    ],
    [
      "a stored override with an unknown strategy and nothing below it",
      { strategy: "delete" },
      { ...none, source: "override-incomplete" },
    ],
  ])("%s", async (_case, override, expected) => {
    const tenant = as();
    if (override) {
      const config = JSON.stringify(override);
      const row = { entityName: "session", config, reason: "test-setup" };
      await tenant.seed(tenantRetentionOverrideEntity, row);
    }

    expect(await policyFor(tenant)).toMatchObject(expected);
    expect(await policyFor(as())).toMatchObject(none);
  });
});
