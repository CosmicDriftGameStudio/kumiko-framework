// The probe feature of the collected-mail tests: notification kinds for every collection rule.

import {
  createSystemUser,
  defineFeature,
  defineWriteHandler,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { DeliveryHandlers } from "../constants.ts";

export const DEADLINE = "collected-probe:notify:deadline";
export const REPORT = "collected-probe:notify:report";
export const LOGIN = "collected-probe:notify:login";
export const FIRE = "collected-probe:notify:fire";
export const PROMO = "collected-probe:notify:promo";
export const MAIL_ONLY = "collected-probe:notify:mailonly";
export const OWN_TEMPLATES = "collected-probe:notify:owntemplates";
export const NO_TITLE = "collected-probe:notify:notitle";

export const probe = defineFeature("collected-probe", (r) => {
  r.systemScope();
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
      "delivery.category.reports.label": { en: "Reports" },
      "delivery.category.reports.hint": { en: "Finished reports." },
      "delivery.category.logins.label": { en: "Sign-ins" },
      "delivery.category.logins.hint": { en: "New sign-ins." },
      "delivery.category.fires.label": { en: "Fires" },
      "delivery.category.fires.hint": { en: "Fires." },
      "delivery.category.promos.label": { en: "Offers" },
      "delivery.category.promos.hint": { en: "Offers." },
      "delivery.category.mailonly.label": { en: "Mail only" },
      "delivery.category.mailonly.hint": { en: "Only by mail." },
    },
  });
  r.writeHandler(
    defineWriteHandler({
      name: "resolve",
      schema: z.object({ subjectKey: z.string() }),
      access: { roles: ["User"] },
      systemScope: true,
      handler: async (event, ctx) => {
        await ctx.dispatch.writeAs(
          createSystemUser(event.user.tenantId),
          DeliveryHandlers.withdraw,
          { subjectKey: event.payload.subjectKey },
        );
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
  r.notification({
    name: "deadline",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
      substitute: true,
    },
  });
  r.notification({
    name: "report",
    catalog: {
      kind: "notice",
      category: "reports",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 7 * 24 * 60,
    },
  });
  r.notification({
    name: "login",
    catalog: {
      kind: "security",
      category: "logins",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
  r.notification({
    name: "promo",
    requiresOptIn: true,
    unsubscribe: true,
    catalog: {
      kind: "marketing",
      category: "promos",
      channels: { inApp: "off", email: "off" },
      timeToLiveMinutes: 7 * 24 * 60,
    },
  });
  r.notification({
    name: "mailonly",
    catalog: {
      kind: "notice",
      category: "mailonly",
      channels: { email: "on" },
      timeToLiveMinutes: 7 * 24 * 60,
    },
  });
  // Phone only: it shares the category but never uses the mail channel.
  r.notification({
    name: "deadlinepush",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { push: "on" },
      timeToLiveMinutes: 12 * 60,
    },
    templates: { push: () => ({ title: "A deadline is near" }) },
  });
  // The own email template is deliberately terse; the in-app list says more than the mail may.
  r.notification({
    name: "owntemplates",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
    templates: {
      email: () => ({ title: "Something new, please sign in" }),
      inApp: () => ({ title: "Shown in the list", body: "In-app text with 4,200 EUR" }),
    },
  });
  r.notification({
    name: "notitle",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
      substitute: true,
    },
    templates: {
      email: () => ({}),
      inApp: () => ({ title: "Shown in the list", body: "In-app text" }),
    },
  });
  r.notification({
    name: "fire",
    catalog: {
      kind: "alarm",
      category: "fires",
      channels: { email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
});
