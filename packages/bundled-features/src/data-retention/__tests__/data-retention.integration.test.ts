// Boot smoke test — verifies that the data-retention feature starts in
// setupTestStack and that its entity schema is valid.
//
// Deeper integration (cleanup job with DB operations, strategy dispatch,
// and cron trigger) is not covered here. This smoke test catches boot
// validation or entity-definition failures early.

import { describe, expect, test } from "bun:test";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { createDataRetentionFeature } from "../feature.ts";

const feature = createDataRetentionFeature();

const stack = setupTestStackForSuite(() => ({ features: [feature] }));

describe("data-retention :: feature-definition smoke", () => {
  test("Feature laedt clean (Boot-Validation passed)", () => {
    // setupTestStack loaded the feature in beforeAll; if boot validation
    // failed, this block would never run.
    expect(stack).toBeDefined();
    expect(feature.name).toBe("data-retention");
  });

  test("tenantRetentionOverride-Entity is registered", () => {
    expect(feature.entities?.["tenant-retention-override"]).toBeDefined();
  });

  test("Entity definition has UNIQUE(tenantId, entityName) as a 1:1 constraint", () => {
    const entity = feature.entities?.["tenant-retention-override"];
    const indexes = entity?.indexes ?? [];
    const uniqueIndex = indexes.find((i) => i.unique === true);
    expect(uniqueIndex).toBeDefined();
    expect(uniqueIndex?.columns).toEqual(["tenantId", "entityName"]);
  });
});
