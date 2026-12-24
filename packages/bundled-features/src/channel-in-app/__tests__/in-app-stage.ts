import { createSseBroker } from "@cosmicdrift/kumiko-framework/api";
import {
  defineFeature,
  type FeatureDefinition,
  type SessionUser,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { InAppInboxResult } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import * as z from "zod";
import { createConfigFeature } from "../../config/feature.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { InAppHandlers, InAppQueries } from "../constants.ts";
import { type ChannelInAppOptions, createChannelInAppFeature } from "../feature.ts";
import { inAppChannel } from "../in-app-channel.ts";

const deliverySchema = z.object({
  userId: z.string(),
  titles: z.array(z.string()),
  body: z.string().default("probe body"),
  data: z.record(z.string(), z.unknown()).optional(),
  idempotencyKey: z.string().optional(),
  notifyCallId: z.string().optional(),
  subjectKey: z.string().optional(),
});
type Delivery = Partial<Omit<z.input<typeof deliverySchema>, "userId" | "titles">>;

type Frame = { channel: string; type: string; data: Record<string, unknown> };

/** Deliveries go through the real `inAppChannel.send`, the inbox is read over HTTP like the bell. */
export function inAppSuite(options: ChannelInAppOptions = {}, apps: FeatureDefinition[] = []) {
  const frames: Frame[] = [];
  const channelsDown = new Set<string>();
  const memoryBroker = createSseBroker();
  const sseBroker: typeof memoryBroker = {
    ...memoryBroker,
    async pushToChannel(channel, event) {
      if (channelsDown.has(channel)) throw new Error("redis down");
      frames.push({ channel, type: event.type, data: event.data });
      return memoryBroker.pushToChannel(channel, event);
    },
  };
  const probe = defineFeature("inapp-probe", (r) => {
    r.writeHandler(
      probeWriteHandler(
        "deliver",
        deliverySchema,
        async ({ db, registry }, { userId, titles, body, data, ...keys }, { tenantId }) => {
          const statuses: string[] = [];
          for (const title of titles) {
            const message = { notificationType: "inapp-probe:notify:probe", title, body, data };
            const context = { db, registry, sseBroker, tenantId, ...keys };
            statuses.push((await inAppChannel.send(userId, message, context)).status);
          }
          return statuses;
        },
        ["User"],
      ),
    );
  });
  const stack = setupTestStackForSuite(() => ({
    sseBroker,
    features: [
      createConfigFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelInAppFeature(options),
      probe,
      ...apps,
    ],
  }));

  const inbox = (user: SessionUser, payload: Record<string, unknown> = {}) =>
    stack.http.queryOk<InAppInboxResult>(InAppQueries.inbox, payload, user);

  return {
    stack,
    inbox,
    /** Several titles are stored in one transaction. The message lies in the tenant of `to`. */
    deliver: (to: SessionUser, titles: string | string[], delivery: Delivery = {}) =>
      stack.http.writeOk<string[]>(
        "inapp-probe:write:deliver",
        { ...delivery, userId: to.id, titles: [titles].flat() },
        { ...to, roles: ["User"] },
      ),
    titlesOf: async (user: SessionUser, payload: Record<string, unknown> = {}) =>
      (await inbox(user, payload)).rows.map((row) => row.title),
    async rowOf(user: SessionUser, title: string) {
      const row = (await inbox(user)).rows.find((entry) => entry.title === title);
      if (row === undefined) throw new Error(`no inbox row ${title}`);
      return row;
    },
    markRead: (user: SessionUser, id: number) =>
      stack.http.writeOk(InAppHandlers.markRead, { id }, user),
    readState: (user: SessionUser, keys: string[]) =>
      stack.http.queryOk<{ rows: { key: string; readAt: string | null }[] }>(
        InAppQueries.readStateByKeys,
        { keys },
        user,
      ),
    framesOf: ({ tenantId }: SessionUser) =>
      frames.filter((frame) => frame.channel === tenantChannel(tenantId)),
    failPushesTo: ({ tenantId }: SessionUser) => channelsDown.add(tenantChannel(tenantId)),
  };
}
