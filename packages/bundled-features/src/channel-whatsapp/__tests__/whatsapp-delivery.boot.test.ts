import { describe, expect, test } from "bun:test";
import { defineFeature, validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createComplianceProfilesFeature } from "../../compliance-profiles/index.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createSecretsFeature } from "../../secrets/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createChannelWhatsappFeature } from "../feature.ts";

const base = [
  createConfigFeature(),
  createSecretsFeature(),
  createUserFeature(),
  createTenantFeature(),
  createComplianceProfilesFeature(),
  createTenantLifecycleFeature(),
  createDeliveryFeature(),
];
const whatsappWithDelivery = createChannelWhatsappFeature({
  delivery: { phoneNumberId: "109876543210" },
});

const reminder = (withTemplate: boolean) =>
  defineFeature("shop", (r) => {
    r.requires({ features: ["delivery"] });
    r.translations({
      keys: {
        "delivery.category.orders.label": { en: "Orders" },
        "delivery.category.orders.hint": { en: "Shipping updates" },
      },
    });
    r.notification({
      name: "shipped",
      ...(withTemplate && {
        templates: {
          whatsapp: () => ({
            title: "Shipped",
            template: { name: "order_shipped", language: "pt_BR" },
          }),
        },
      }),
      catalog: {
        kind: "notice",
        category: "orders",
        channels: { whatsapp: "on" },
        timeToLiveMinutes: 60,
      },
    });
  });

describe("channel-whatsapp delivery boot validation", () => {
  test("a catalog entry that allows whatsapp without templates.whatsapp does not boot", () => {
    expect(() => validateBoot([...base, whatsappWithDelivery, reminder(false)])).toThrow(
      /shop:notify:shipped.*templates\.whatsapp/,
    );
  });

  test("with templates.whatsapp it boots", () => {
    expect(() => validateBoot([...base, whatsappWithDelivery, reminder(true)])).not.toThrow();
  });

  test("without the delivery option the feature needs no delivery and checks no template", () => {
    const dialogOnly = createChannelWhatsappFeature();
    const withoutDelivery = base.filter((feature) => feature.name !== "delivery");
    expect(() => validateBoot([...withoutDelivery, dialogOnly])).not.toThrow();
  });
});
