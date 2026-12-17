import { DELIVERY_CHANNEL_EXTENSION } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { inboxQuery } from "./handlers/inbox.query.ts";
import { markAllReadWrite } from "./handlers/mark-all-read.write.ts";
import { markReadWrite } from "./handlers/mark-read.write.ts";
import { readStateByKeysQuery } from "./handlers/read-state-by-keys.query.ts";
import { unreadCountQuery } from "./handlers/unread-count.query.ts";
import { CHANNEL_IN_APP_I18N } from "./i18n.ts";
import { inAppChannel } from "./in-app-channel.ts";
import { deleteExpiredInAppMessages } from "./retention.job.ts";
import { inAppMessagesTableMeta } from "./tables.ts";

export function createChannelInAppFeature(): FeatureDefinition {
  return defineFeature("channel-in-app", (r) => {
    r.describe(
      "Persists notifications to an in-app inbox table so users can page through them via `queries.inbox` (cursor, total, parsed `target`) and track unread state with `handlers.markRead` / `handlers.markAllRead` and `queries.unreadCount`. A notification links to a screen when `data.target` is set with `inAppTarget(screenId, entityId?)`. The renderer shell shows a bell with a live unread badge whenever this feature is mounted. Requires `delivery`; no external service needed \u2014 messages are stored in the app's own database.",
    );
    r.uiHints({
      displayLabel: "In-App Inbox",
      category: "notifications",
      recommended: false,
    });
    r.requires({ features: ["delivery"] });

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
    });

    r.job({
      name: "delete-expired-messages",
      trigger: { cron: "23 3 * * *" },
      perTenant: true,
      concurrency: "skip",
      handler: (_payload, ctx) => deleteExpiredInAppMessages(ctx.db, ctx.tz.now()),
    });

    const handlers = {
      markRead: r.writeHandler(markReadWrite),
      markAllRead: r.writeHandler(markAllReadWrite),
    };

    const queries = {
      inbox: r.queryHandler(inboxQuery),
      unreadCount: r.queryHandler(unreadCountQuery),
      readStateByKeys: r.queryHandler(readStateByKeysQuery),
    };

    return { handlers, queries };
  });
}
