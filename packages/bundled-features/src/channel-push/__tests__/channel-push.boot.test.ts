import { describe, expect, test } from "bun:test";
import { defineFeature, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createJobsFeature } from "../../jobs/feature.ts";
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
  test("device mode boots with sessions and jobs", () => {
    const features = [
      ...base,
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createJobsFeature(),
      createChannelPushFeature({ transport: createInMemoryPushTransport() }),
    ];
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("device mode without the jobs feature does not boot", () => {
    const features = [
      ...base,
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createChannelPushFeature({ transport: createInMemoryPushTransport() }),
    ];
    expect(() => validateBoot(features)).toThrow(/jobs/);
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

  describe("catalog notifications that allow push", () => {
    const pushFeature = createChannelPushFeature({
      transport: createInMemoryPushTransport(),
      resolveToken: async () => null,
    });
    const alarm = (withTemplate: boolean) =>
      defineFeature("shop", (r) => {
        r.requires({ features: ["delivery"] });
        r.translations({
          keys: {
            "delivery.category.payments.label": { en: "Payments" },
            "delivery.category.payments.hint": { en: "Failed and due payments" },
          },
        });
        r.notification({
          name: "payment-failed",
          ...(withTemplate && { templates: { push: () => ({ title: "Payment failed" }) } }),
          catalog: {
            kind: "alarm",
            category: "payments",
            channels: { push: "on" },
            timeToLiveMinutes: 30,
          },
        });
      });

    test("without templates.push the boot fails and names the notification", () => {
      expect(() => validateBoot([...base, pushFeature, alarm(false)])).toThrow(
        /shop:notify:payment-failed.*templates\.push/,
      );
    });

    test("with templates.push it boots", () => {
      expect(() => validateBoot([...base, pushFeature, alarm(true)])).not.toThrow();
    });

    test("a catalog entry without the push channel needs no push text", () => {
      const inAppOnly = defineFeature("shop", (r) => {
        r.requires({ features: ["delivery"] });
        r.translations({
          keys: {
            "delivery.category.tips.label": { en: "Tips" },
            "delivery.category.tips.hint": { en: "Hints for getting started" },
          },
        });
        r.notification({
          name: "tip",
          catalog: {
            kind: "notice",
            category: "tips",
            channels: { inApp: "on" },
            timeToLiveMinutes: 30,
          },
        });
      });
      expect(() => validateBoot([...base, pushFeature, inAppOnly])).not.toThrow();
    });
  });
});
