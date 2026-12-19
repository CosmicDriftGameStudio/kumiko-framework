// The test mail is a stored template. An app without a mail renderer must not offer a button
// that can only answer that nothing went out.

import { describe, expect, test } from "bun:test";
import { buildAppSchema, createRegistry } from "@cosmicdrift/kumiko-framework/engine";
import { createConfigFeature } from "../../config/feature.ts";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createRendererMailHtmlFeature } from "../../renderer-mail-html/index.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createUserFeature } from "../../user/feature.ts";
import { createDeliveryFeature } from "../feature.ts";
import { SENDER_SETTINGS_SCREEN_ID } from "../sender-settings.ts";

const base = () => [
  createConfigFeature(),
  createUserFeature(),
  createTenantFeature(),
  createDeliveryFeature(),
];

function senderTestButtons(features: ReturnType<typeof base>): readonly string[] {
  const delivery = buildAppSchema(createRegistry(features)).features.find(
    (schema) => schema.featureName === "delivery",
  );
  const screen = delivery?.screens.find((candidate) =>
    candidate.id.endsWith(SENDER_SETTINGS_SCREEN_ID),
  );
  if (screen === undefined || screen.type !== "configEdit") {
    throw new Error("sender settings screen missing from the app schema");
  }
  return (screen.actions ?? []).map((action) => action.id);
}

describe("the sender settings offer the test mail only where mail templates exist", () => {
  test("an app without template-resolver shows no test button", () => {
    expect(senderTestButtons(base())).toEqual([]);
  });

  test("an app with template-resolver shows it", () => {
    const features = [
      ...base(),
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
    ];
    expect(senderTestButtons(features)).toEqual(["send-test"]);
  });
});
