import { describe, expect, test } from "bun:test";
import {
  access,
  createRegistry,
  defineFeature,
  isOpenToAllGranted,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { rolesOf } from "@cosmicdrift/kumiko-testing/helpers";
import { createConfigFeature } from "../../config/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { DELIVERY_CHANNEL_EXTENSION, DELIVERY_LOG_SCREEN_ID } from "../constants.ts";
import { collectChannels } from "../delivery-service.ts";
import { createDeliveryFeature } from "../feature.ts";

describe("delivery screens + handler access alignment", () => {
  const features = [createConfigFeature(), createTenantFeature(), createDeliveryFeature()];

  test("boot-validates with delivery-log screen registered", () => {
    expect(() => validateBoot(features)).not.toThrow();
  });

  test("delivery-log screen is projectionList, access.admin-gated", () => {
    const delivery = createDeliveryFeature();
    const screen = delivery.screens[DELIVERY_LOG_SCREEN_ID];
    expect(screen?.type).toBe("projectionList");
    expect(rolesOf(screen?.access)).toEqual([...access.admin]);
  });

  test("delivery log handler shares access.admin", () => {
    const delivery = createDeliveryFeature();
    expect(rolesOf(delivery.queryHandlers["log"]?.access)).toEqual([...access.admin]);
  });

  test("access option narrows the delivery-log screen and every query behind its masks", () => {
    const delivery = createDeliveryFeature({ access: access.systemAdmin });
    const screen = delivery.screens[DELIVERY_LOG_SCREEN_ID];
    expect(rolesOf(screen?.access)).toEqual([...access.systemAdmin]);
    for (const query of ["log", "address-blocks", "address-history"]) {
      expect(rolesOf(delivery.queryHandlers[query]?.access)).toEqual([...access.systemAdmin]);
    }
  });

  test("access option leaves the preferences handler openToAll — that's per-user, not an admin surface", () => {
    const delivery = createDeliveryFeature({ access: access.systemAdmin });
    const preferencesAccess = delivery.queryHandlers["preferences"]?.access;
    expect(preferencesAccess !== undefined && isOpenToAllGranted(preferencesAccess)).toBe(true);
  });

  test("collectChannels fails loud on a registration with invalid options", () => {
    const broken = defineFeature("broken-channel", (r) => {
      // @ts-expect-error resolve/send are required — proves the guard rejects a malformed options bag instead of silently dropping the channel
      r.applyExtension({ name: DELIVERY_CHANNEL_EXTENSION, entity: "bad-entity", anything: 1 });
    });
    const registry = createRegistry([...features, broken]);
    expect(() => collectChannels(registry)).toThrow(
      `${DELIVERY_CHANNEL_EXTENSION} registration for "bad-entity" has invalid options`,
    );
  });

  test("collectChannels rejects an unknown mode and a non-function render", () => {
    const channelBase = {
      resolve: async () => null,
      send: async () => ({ success: true }),
    };
    for (const [name, options] of [
      ["bad-mode", { ...channelBase, mode: "async" }],
      ["no-mode", { ...channelBase, mode: undefined }],
      ["bad-render", { ...channelBase, mode: "queued", render: "x" }],
    ] as const) {
      const broken = defineFeature(`broken-${name}`, (r) => {
        // @ts-expect-error deliberately malformed options (JS consumer / cast)
        r.applyExtension({ name: DELIVERY_CHANNEL_EXTENSION, entity: name, ...options });
      });
      const registry = createRegistry([...features, broken]);
      expect(() => collectChannels(registry)).toThrow(
        `registration for "${name}" has invalid options`,
      );
    }
  });

  test("boot-validates with a narrowed access option", () => {
    expect(() =>
      validateBoot([
        createConfigFeature(),
        createTenantFeature(),
        createDeliveryFeature({ access: access.systemAdmin }),
      ]),
    ).not.toThrow();
  });
});
