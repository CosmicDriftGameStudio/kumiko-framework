// @runtime dev
//
// Dev-only stage for the "Collected" choice of the notification settings: one kind of notice with
// a week of lifetime (so a person may have it collected into one mail), plus the handler the seed
// calls to report some. Like notes-feature.ts it stays out of APP_FEATURES; nothing here ships to prod.

import { inAppTarget } from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  defineFeature,
  type FeatureDefinition,
  QnTypes,
  qn,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";

export const DEADLINE_DEMO_FEATURE = "deadline-demo";
export const DEADLINE_NEAR_NOTIFICATION = qn(
  DEADLINE_DEMO_FEATURE,
  QnTypes.notify,
  "deadline-near",
);
export const DEADLINE_REMIND_HANDLER = qn(DEADLINE_DEMO_FEATURE, QnTypes.write, "deadline:remind");

export const deadlineDemoFeature: FeatureDefinition = defineFeature(DEADLINE_DEMO_FEATURE, (r) => {
  r.describe(
    "Dev-only notice kind that can be collected into one mail, with a handler that reports it to a person.",
  );
  r.requires({ features: ["delivery"] });
  r.systemScope();

  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines", de: "Fristen" },
      "delivery.category.deadlines.hint": {
        en: "Deadlines and approvals that wait for you.",
        de: "Fristen und Freigaben, die auf dich warten.",
      },
    },
  });

  r.notification({
    name: "deadline-near",
    variables: {
      title: templateVariable.text({ required: true }),
      body: templateVariable.text({ required: true }),
    },
    template: {
      en: {
        body: '<h1><span data-variable="title"></span></h1><p><span data-variable="body"></span></p>',
      },
    },
    meta: { en: { subject: "A deadline needs you" } },
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 7 * 24 * 60,
    },
    templates: {
      inApp: (data) => ({ title: String(data["title"]), body: String(data["body"]) }),
    },
  });

  r.writeHandler({
    name: "deadline:remind",
    schema: z.object({ userId: z.uuid(), title: z.string(), body: z.string() }),
    handler: async (event, ctx) => {
      if (ctx.notify === undefined) {
        throw new Error("deadline:remind needs ctx.notify, mount the delivery feature");
      }
      const { userId, title, body } = event.payload;
      await ctx.notify(DEADLINE_NEAR_NOTIFICATION, {
        to: userId,
        data: { title, body, target: inAppTarget("note-list") },
      });
      return { isSuccess: true as const, data: {} };
    },
    access: { roles: [ROLES.TenantAdmin, ROLES.SystemAdmin] },
    systemScope: true,
  });
});
