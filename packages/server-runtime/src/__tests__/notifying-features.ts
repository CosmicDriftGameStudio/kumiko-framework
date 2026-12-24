// Features of an app that only call ctx.notify, from handlers and from a worker job, and an email
// channel that keeps what it was asked to send.

import {
  type ChannelMessage,
  DELIVERY_CHANNEL_EXTENSION,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { defineFeature, emitEvent, type NotifyFn } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { TENANT_ID } from "./boot-stage.ts";

function wiredNotify(ctx: { readonly notify?: NotifyFn }): NotifyFn {
  if (!ctx.notify) throw new Error("the boot wired no ctx.notify");
  return ctx.notify;
}

const OPS_NOTIFICATION = "ops:notify:announcement";
export const opsFeature = defineFeature("ops", (r) => {
  r.requires({ features: ["delivery"] });
  r.writeHandler({
    name: "announce",
    schema: z.object({
      route: z.record(z.string(), z.string()),
      immediate: z.boolean().optional(),
    }),
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: await wiredNotify(ctx)(OPS_NOTIFICATION, {
        route: event.payload.route,
        data: { title: "Deploy done" },
        ...(event.payload.immediate && { immediate: true }),
      }),
    }),
  });
  r.writeHandler({
    name: "announce-tenant",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async (_event, ctx) => ({
      isSuccess: true as const,
      data: await wiredNotify(ctx)(OPS_NOTIFICATION, {
        to: { tenant: TENANT_ID },
        data: { title: "Maintenance tonight" },
      }),
    }),
  });
});

export const sentMessages: ChannelMessage[] = [];

export const captureEmailChannelFeature = defineFeature("channel-email", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "inline",
    send: async (address, message) => {
      sentMessages.push(message);
      return { status: "sent", address };
    },
  });
});

export const digestFeature = defineFeature("digest-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "digest",
    unsubscribe: true,
    templates: { email: (data, { locale }) => ({ ...data, writtenIn: locale }) },
  });
  const triggered = r.defineEvent("triggered", z.object({}), { piiFields: "none" });
  r.writeHandler({
    name: "trigger",
    schema: z.object({}),
    access: { roles: ["SystemAdmin"] },
    handler: async (_event, ctx) => {
      await emitEvent(ctx, triggered, {
        aggregateId: crypto.randomUUID(),
        expectedVersion: 0,
        aggregateType: "digest-request",
        payload: {},
      });
      return { isSuccess: true as const, data: {} };
    },
  });
  r.job({
    name: "send-digest",
    trigger: { on: "triggered" },
    runIn: "worker",
    handler: async (_payload, ctx) => {
      await wiredNotify(ctx)("digest-probe:notify:digest", {
        route: { email: "reader@external.test" },
        data: { title: "Digest" },
        immediate: true,
      });
    },
  });
});
