import { deleteMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  EXT_TENANT_DATA,
  type FeatureDefinition,
  type TenantDataDestroyHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { BROADCASTS_FEATURE, BroadcastJobNames } from "./constants.ts";
import {
  changeBroadcastWrite,
  copyBroadcastWrite,
  createBroadcastWrite,
  removeBroadcastWrite,
} from "./handlers/draft.write.ts";
import { probeBroadcastWrite } from "./handlers/probe.write.ts";
import {
  broadcastDetailQuery,
  broadcastRecipientsQuery,
  listBroadcastsQuery,
  tenantOptionsQuery,
} from "./handlers/queries.ts";
import {
  approveBroadcastWrite,
  recallBroadcastWrite,
  rejectBroadcastWrite,
  submitBroadcastWrite,
} from "./handlers/review.write.ts";
import {
  cancelBroadcastWrite,
  resumeBroadcastWrite,
  stopBroadcastWrite,
} from "./handlers/run.write.ts";
import { BROADCASTS_I18N } from "./i18n.ts";
import { registerBroadcastNotifications } from "./notifications.ts";
import { registerBroadcastScreens } from "./screens.ts";
import { sendBroadcasts } from "./send-job.ts";
import {
  broadcastEntity,
  broadcastRecipientsTable,
  broadcastRecipientsTableMeta,
  broadcastsTable,
} from "./tables.ts";

const recipientsDestroyHook: TenantDataDestroyHook = async (ctx) => {
  await deleteMany(ctx.db, broadcastRecipientsTable, { tenantId: ctx.tenantId });
};

export function createBroadcastsFeature(): FeatureDefinition {
  return defineFeature(BROADCASTS_FEATURE, (r) => {
    r.describe(
      "Broadcast messages from the operator to the teams of the service: a SystemAdmin writes a text, a second SystemAdmin approves it after seeing the text and the checked recipient count, then one job hands it to the delivery core person by person (email and in-app entry, category operator-news). The recipient list is frozen at approval, a stop withdraws everything still queued with one withdrawal and nobody gets anything more by email. Only this feature may use the `broadcast:` subject key prefix.",
    );
    r.uiHints({
      displayLabel: "Operator \u00b7 Broadcast messages",
      category: "notifications",
      recommended: false,
    });
    r.systemScope();
    r.requires({ features: ["delivery", "tenant", "tenant-lifecycle", "user"] });

    r.entity({ ...broadcastEntity, backingTable: broadcastsTable });
    r.storeTable(broadcastRecipientsTableMeta, {
      reason: "read_side.broadcast_recipient_list_frozen_at_approval",
    });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: "broadcast",
      destroy: recipientsDestroyHook,
    });

    registerBroadcastNotifications(r);

    r.writeHandler(createBroadcastWrite);
    r.writeHandler(changeBroadcastWrite);
    r.writeHandler(copyBroadcastWrite);
    r.writeHandler(removeBroadcastWrite);
    r.writeHandler(probeBroadcastWrite);
    r.writeHandler(submitBroadcastWrite);
    r.writeHandler(approveBroadcastWrite);
    r.writeHandler(rejectBroadcastWrite);
    r.writeHandler(recallBroadcastWrite);
    r.writeHandler(stopBroadcastWrite);
    r.writeHandler(resumeBroadcastWrite);
    r.writeHandler(cancelBroadcastWrite);
    r.queryHandler(listBroadcastsQuery);
    r.queryHandler(broadcastDetailQuery);
    r.queryHandler(broadcastRecipientsQuery);
    r.queryHandler(tenantOptionsQuery);

    // The job of each tenant hands over only the recipients of that tenant, so a stop or a slow tenant never blocks the others.
    r.job({
      name: BroadcastJobNames.send,
      trigger: { cron: "* * * * *" },
      perTenant: true,
      concurrency: "skip",
      handler: (_payload, ctx) => sendBroadcasts(ctx),
    });

    registerBroadcastScreens(r);
    r.translations({ keys: BROADCASTS_I18N });
  });
}
