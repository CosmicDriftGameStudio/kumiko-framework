import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import { collectChannels } from "../delivery-service.ts";
import { overridesOptOut } from "../notification-catalog.ts";
import { createNotificationLabeller } from "../notification-label.ts";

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
      // Only queued channels wait in the send job; an inline channel (in-app) has nothing to hold back.
      const queued = new Set(
        collectChannels(ctx.registry)
          .filter((channel) => channel.mode === "queued")
          .map((channel) => channel.name),
      );
      const channels = new Set<string>();
      for (const definition of notifications.values()) {
        for (const channel of Object.keys(definition.catalog?.channels ?? {})) {
          if (queued.has(channel)) channels.add(channel);
        }
      }
      return {
        rows: [...channels].map((channel) => {
          const key = `delivery.channel.${channel}`;
          const label = i18n.t(key, ctx.locale);
          return { value: channel, label: label === key ? channel : label };
        }),
      };
    }
    const labelOf = createNotificationLabeller(ctx.registry, ctx.locale);
    // Security messages ignore a hold, so offering them would promise something the send does not do.
    const rows = [...notifications]
      .filter(
        ([, definition]) =>
          definition.catalog === undefined || !overridesOptOut(definition.catalog),
      )
      .map(([type]) => ({ value: type, label: labelOf(type) }));
    return { rows: rows.sort((a, b) => a.label.localeCompare(b.label)) };
  },
});
