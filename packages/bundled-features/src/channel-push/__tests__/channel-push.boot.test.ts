import { describe, expect, test } from "bun:test";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createChannelPushFeature } from "../feature.ts";
import { createInMemoryPushTransport } from "../types.ts";

const base = [
  createConfigFeature(),
  createUserFeature(),
  createTenantFeature(),
  createDeliveryFeature(),
];

describe("channel-push boot validation", () => {
  test("device mode boots with sessions", () => {
    const features = [
      ...base,
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createChannelPushFeature({ transport: createInMemoryPushTransport() }),
    ];
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("device mode without sessions does not boot", () => {
    const features = [
      ...base,
      createChannelPushFeature({ transport: createInMemoryPushTransport() }),
    ];
    expect(() => validateBoot(features)).toThrow();
  });

  test("resolveToken mode boots without sessions", () => {
    const features = [
      ...base,
      createChannelPushFeature({
        transport: createInMemoryPushTransport(),
        resolveToken: async () => null,
      }),
    ];
    expect(() => validateBoot(features)).not.toThrow();
  });
});
