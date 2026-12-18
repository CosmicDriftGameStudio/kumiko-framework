// A message is written and cannot be approved by its author.
// The author cannot approve alone; the full flow with two operators is in
// packages/bundled-features/src/broadcasts/__tests__.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createBroadcastsFeature } from "@cosmicdrift/kumiko-bundled-features/broadcasts";
import { createChannelInAppFeature } from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";

let stack: TestStack;
const first = createTestUser({ id: 9101, roles: ["SystemAdmin"] });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createComplianceProfilesFeature(),
      createTenantLifecycleFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(),
      createBroadcastsFeature(),
    ],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("broadcast message flow", () => {
  test("the author cannot approve alone", async () => {
    const { id } = await stack.http.writeOk<{ id: string }>(
      "broadcasts:write:create",
      {
        subject: "Wartung am Samstag",
        text: "Von 6 bis 7 Uhr nicht erreichbar.",
        scope: "all",
        reach: "all-members",
      },
      first,
    );
    expect(id).toBeTruthy();
    await stack.http.writeErr(
      "broadcasts:write:approve",
      { id, version: 1, expectedCount: 0 },
      first,
    );
  });
});
