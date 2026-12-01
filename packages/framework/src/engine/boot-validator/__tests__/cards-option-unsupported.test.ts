// layout.sectionStyle and the section width only take effect on projectionDetail; configEdit
// and actionForm must reject them at boot instead of ignoring them.
import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { createTenantConfig } from "../../config-helpers.ts";
import { defineFeature } from "../../define-feature.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

function configEditWith(layout: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.config({ keys: { "site-name": createTenantConfig("text", { default: "" }) } });
    r.screen({
      id: "settings",
      type: "configEdit",
      scope: "tenant",
      configKeys: { siteName: "shop:config:site-name" },
      fields: { siteName: { type: "text" } },
      layout,
    } as never);
  });
}

function actionFormWith(layout: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.writeHandler({
      name: "item:set-status",
      schema: z.object({ status: z.string() }),
      handler: async () => ({ isSuccess: true as const, data: {} }),
      access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
    });
    r.screen({
      id: "set-status",
      type: "actionForm",
      handler: "shop:write:item:set-status",
      fields: { status: { type: "text" } },
      layout,
    } as never);
  });
}

const builders = [
  ["configEdit", configEditWith],
  ["actionForm", actionFormWith],
] as const;

describe.each(builders)("%s rejects projectionDetail-only layout options", (kind, build) => {
  const fieldName = kind === "configEdit" ? "siteName" : "status";

  test("layout.sectionStyle fails boot", () => {
    expect(() =>
      validateBoot([build({ sectionStyle: "cards", sections: [{ fields: [fieldName] }] })]),
    ).toThrow(new RegExp(`\\(${kind}\\) sets layout\\.sectionStyle`));
  });

  test("a section width fails boot", () => {
    expect(() =>
      validateBoot([build({ sections: [{ title: "Main", fields: [fieldName], width: "half" }] })]),
    ).toThrow(new RegExp(`\\(${kind}\\) section "Main" sets width`));
  });

  test("a plain layout boots", () => {
    expect(() =>
      validateBoot([build({ sections: [{ title: "Main", fields: [fieldName] }] })]),
    ).not.toThrow();
  });
});
