import { DELIVERY_CHANNEL_EXTENSION } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { inboxQuery } from "./handlers/inbox.query.ts";
import { inboxAcrossMembershipsQuery } from "./handlers/inbox-across-memberships.query.ts";
import { markAllReadWrite } from "./handlers/mark-all-read.write.ts";
import { markAllReadAcrossMembershipsWrite } from "./handlers/mark-all-read-across-memberships.write.ts";
import { markReadWrite } from "./handlers/mark-read.write.ts";
import { markReadAcrossMembershipsWrite } from "./handlers/mark-read-across-memberships.write.ts";
import { readStateByKeysQuery } from "./handlers/read-state-by-keys.query.ts";
import { unreadCountQuery } from "./handlers/unread-count.query.ts";
import { unreadCountAcrossMembershipsQuery } from "./handlers/unread-count-across-memberships.query.ts";
import { CHANNEL_IN_APP_I18N } from "./i18n.ts";
import { inAppChannel } from "./in-app-channel.ts";
import { deleteExpiredInAppMessages } from "./retention.job.ts";
import { inAppMessagesTableMeta } from "./tables.ts";

export type ChannelInAppOptions = {
  // One list for all administrations a person belongs to: inbox, unread count, mark one and mark all
  // read span every active membership and each row names its tenant. Off: only the signed-in tenant.
  readonly acrossMemberships?: boolean;
};

export function createChannelInAppFeature(options: ChannelInAppOptions = {}): FeatureDefinition {
  const across = options.acrossMemberships === true;
  return defineFeature("channel-in-app", (r) => {
    if (across) r.systemScope();
    r.describe(
      "Persists notifications to an in-app inbox table so users can page through them via `queries.inbox` (cursor, total, parsed `target`) and track unread state with `handlers.markRead` / `handlers.markAllRead` and `queries.unreadCount`. A notification links to a screen when `data.target` is set with `inAppTarget(screenId, entityId?)`. The renderer shell shows a bell with a live unread badge whenever this feature is mounted. With `createChannelInAppFeature({ acrossMemberships: true })` the inbox, the unread count, mark one and mark all as read span all active memberships of the person and each inbox row names its tenant (`tenantId`, `tenantName`); memberships come from the database for the signed-in person, ended ones and disabled tenants do not count, and the live update arrives only from the signed-in tenant. Requires `delivery` (and `tenant` with `acrossMemberships`); no external service needed \u2014 messages are stored in the app's own database.",
    );
    r.uiHints({
      displayLabel: "In-App Inbox",
      category: "notifications",
      recommended: false,
    });
    r.requires({ features: ["delivery"] });
    if (across) r.requires({ features: ["tenant"] });

    r.storeTable(inAppMessagesTableMeta, {
      reason: "read_side.in_app_messages",
    });

    // Register as delivery channel via extension system
    r.translations({ keys: CHANNEL_IN_APP_I18N });
    r.applyExtension({
      name: DELIVERY_CHANNEL_EXTENSION,
      entity: "inApp",
      mode: inAppChannel.mode,
      resolve: inAppChannel.resolve,
      send: inAppChannel.send,
      wasRead: inAppChannel.wasRead,
      withdraw: inAppChannel.withdraw,
    });

    r.job({
      name: "delete-expired-messages",
      trigger: { cron: "23 3 * * *" },
      perTenant: true,
      concurrency: "skip",
      handler: (_payload, ctx) => deleteExpiredInAppMessages(ctx.db, ctx.tz.now()),
    });

    const markReadHandler = across ? markReadAcrossMembershipsWrite : markReadWrite;
    const markAllReadHandler = across ? markAllReadAcrossMembershipsWrite : markAllReadWrite;
    const inboxHandler = across ? inboxAcrossMembershipsQuery : inboxQuery;
    const unreadCountHandler = across ? unreadCountAcrossMembershipsQuery : unreadCountQuery;

    const handlers = {
      markRead: r.writeHandler(markReadHandler),
      markAllRead: r.writeHandler(markAllReadHandler),
    };

    const queries = {
      inbox: r.queryHandler(inboxHandler),
      unreadCount: r.queryHandler(unreadCountHandler),
      readStateByKeys: r.queryHandler(readStateByKeysQuery),
    };

    return { handlers, queries };
  });
}
