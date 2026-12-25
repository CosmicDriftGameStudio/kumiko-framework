import { describe, expect, test } from "bun:test";
import { createRegistry, defineFeature, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";
import { createDeliveryFeature, isPlatformNotification } from "../../delivery/index.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/index.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/feature.ts";
import { createTemplateResolverFeature } from "../../template-resolver/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createLifecycleMailsFeature } from "../feature.ts";

const NOTICE = "mailer:notify:notice";

function bootWith(notification: { requiresOptIn?: true; unsubscribe?: true }) {
  const mailer = defineFeature("mailer", (r) => {
    r.requires({ features: ["delivery"] });
    r.notification({ name: "notice", ...notification });
  });
  return validateBoot([
    ...tenantLifecycleFeatures(),
    createUserFeature(),
    createDeliveryFeature(),
    mailer,
    createLifecycleMailsFeature({
      startDate: "2000-01-01",
      steps: [{ id: "welcome", afterDays: 0, notificationType: NOTICE }],
      announcements: [
        {
          id: "new-sub-processor",
          sendFrom: "2101-01-01",
          sendUntil: "2101-02-01",
          notificationType: NOTICE,
        },
      ],
      stopWhen: async () => false,
      appName: "Acme",
      data: async () => ({}),
    }),
  ]);
}

describe("lifecycle-mails announcement boot rules", () => {
  test("a plain notification type boots", () => {
    expect(() => bootWith({})).not.toThrow();
  });

  test("an announcement type with unsubscribe fails boot, so an unsubscribed owner cannot silently miss the notice", () => {
    expect(() => bootWith({ unsubscribe: true })).toThrow(
      /\[lifecycle-mails\/announcement-unsubscribable\]/,
    );
  });

  test("an announcement type with requiresOptIn still fails boot", () => {
    expect(() => bootWith({ requiresOptIn: true })).toThrow(
      /\[lifecycle-mails\/announcement-requires-opt-in\]/,
    );
  });
});

describe("whose look a lifecycle mail wears", () => {
  const STEP = "mailer:notify:welcome";
  const OTHER = "mailer:notify:other";
  const mailer = defineFeature("mailer", (r) => {
    r.requires({ features: ["delivery"] });
    r.notification({ name: "welcome" });
    r.notification({ name: "other" });
  });

  test.each([
    { title: "with a platform brand", brand: { title: "Acme" }, stepFromPlatform: true },
    { title: "without a platform brand", brand: undefined, stepFromPlatform: false },
  ])("$title", ({ brand, stepFromPlatform }) => {
    const registry = createRegistry([
      ...tenantLifecycleFeatures(),
      createUserFeature(),
      createDeliveryFeature(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(brand === undefined ? {} : { platformBrand: brand }),
      mailer,
      createLifecycleMailsFeature({
        startDate: "2000-01-01",
        steps: [{ id: "welcome", afterDays: 0, notificationType: STEP }],
      }),
    ]);

    expect(isPlatformNotification(registry, STEP)).toBe(stepFromPlatform);
    expect(isPlatformNotification(registry, OTHER)).toBe(false);
  });
});
