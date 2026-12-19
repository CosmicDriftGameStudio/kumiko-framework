import { access, defineQueryHandler, type Registry } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import { collectChannels } from "../delivery-channels.ts";
import { overridesOptOut } from "../notification-catalog.ts";
import { createNotificationLabeller, declaredTextOr } from "../notification-label.ts";

// Only queued channels wait in the send job; an inline channel (in-app) has nothing to hold back.
export function queuedChannelNames(registry: Registry): ReadonlySet<string> {
  return new Set(
    collectChannels(registry)
      .filter((channel) => channel.mode === "queued")
      .map((channel) => channel.name),
  );
}

// Security messages ignore a hold, so naming one would promise something the send does not do.
export function holdableNotificationTypes(registry: Registry): readonly string[] {
  return [...registry.getAllNotifications()]
    .filter(
      ([, definition]) => definition.catalog === undefined || !overridesOptOut(definition.catalog),
    )
    .map(([type]) => type);
}

// Choices of the "stop sending" form, labelled in the caller's language: the form shows the labels verbatim.
export const holdOptionsQuery = defineQueryHandler({
  name: "hold-options",
  schema: z.object({ kind: z.enum(["channel", "message"]) }),
  access: { roles: access.systemAdmin },
  agent: { expose: false },
  description:
    "Lists the channels or the messages a delivery hold can target, with plain names in the caller's language; use it to fill the choice lists of the hold form.",
  handler: async (query, ctx) => {
    const i18n = createDeclaredI18n(ctx.registry);
    const notifications = ctx.registry.getAllNotifications();
    if (query.payload.kind === "channel") {
      const queued = queuedChannelNames(ctx.registry);
      const channels = new Set<string>();
      for (const definition of notifications.values()) {
        for (const channel of Object.keys(definition.catalog?.channels ?? {})) {
          if (queued.has(channel)) channels.add(channel);
        }
      }
      return {
        rows: [...channels].map((channel) => ({
          value: channel,
          label: declaredTextOr(i18n, `delivery.channel.${channel}`, ctx.locale, channel),
        })),
      };
    }
    const labelOf = createNotificationLabeller(ctx.registry, ctx.locale);
    const rows = holdableNotificationTypes(ctx.registry).map((type) => ({
      value: type,
      label: labelOf(type),
    }));
    return { rows: rows.sort((a, b) => a.label.localeCompare(b.label)) };
  },
});
