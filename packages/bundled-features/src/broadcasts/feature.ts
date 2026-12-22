import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { BROADCAST_JOB_PRIORITY, BROADCASTS_FEATURE } from "./constants.ts";
import { approveBroadcastWrite } from "./handlers/approve.write.ts";
import { cancelBroadcastWrite } from "./handlers/cancel.write.ts";
import { changeBroadcastWrite } from "./handlers/change.write.ts";
import { copyBroadcastWrite } from "./handlers/copy.write.ts";
import { createBroadcastWrite } from "./handlers/create.write.ts";
import { broadcastDetailQuery } from "./handlers/detail.query.ts";
import { listBroadcastsQuery } from "./handlers/list.query.ts";
import { notifyOperatorsWrite } from "./handlers/notify-operators.write.ts";
import { notifyTenantOperatorsWrite } from "./handlers/notify-tenant-operators.write.ts";
import { probeBroadcastWrite } from "./handlers/probe.write.ts";
import { recallBroadcastWrite } from "./handlers/recall.write.ts";
import { broadcastRecipientsQuery } from "./handlers/recipients.query.ts";
import { rejectBroadcastWrite } from "./handlers/reject.write.ts";
import { removeBroadcastWrite } from "./handlers/remove.write.ts";
import { resumeBroadcastWrite } from "./handlers/resume.write.ts";
import { stopBroadcastWrite } from "./handlers/stop.write.ts";
import { submitBroadcastWrite } from "./handlers/submit.write.ts";
import { tenantOptionsQuery } from "./handlers/tenant-options.query.ts";
import { BROADCASTS_I18N } from "./i18n.ts";
import { registerBroadcastNotifications } from "./notifications.ts";
import { registerBroadcastScreens } from "./screens.ts";
import { sendBroadcasts, startDueBroadcasts } from "./send-job.ts";
import { settleBroadcastResults } from "./settle-results.ts";
import { broadcastEntity, broadcastRecipientsTableMeta, broadcastsTable } from "./tables.ts";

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
    r.requires({ features: ["delivery", "tenant", "user"] });

    r.entity({ ...broadcastEntity, backingTable: broadcastsTable });
    r.storeTable(broadcastRecipientsTableMeta, {
      reason: "read_side.broadcast_recipient_list_frozen_at_approval",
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
    r.writeHandler(notifyOperatorsWrite);
    r.writeHandler(notifyTenantOperatorsWrite);
    r.queryHandler(listBroadcastsQuery);
    r.queryHandler(broadcastDetailQuery);
    r.queryHandler(broadcastRecipientsQuery);
    r.queryHandler(tenantOptionsQuery);

    // One run for the platform: a job per tenant and minute would run and leave an audit entry in
    // every tenant although there is almost never a broadcast to send.
    r.job({
      name: "send",
      priority: BROADCAST_JOB_PRIORITY,
      trigger: { cron: "* * * * *" },
      concurrency: "skip",
      handler: (_payload, ctx) => startDueBroadcasts(ctx),
    });
    // The job of each tenant hands over only the recipients of that tenant, so a stop or a slow tenant never blocks the others.
    r.job({
      name: "hand-over",
      priority: BROADCAST_JOB_PRIORITY,
      trigger: { manual: true },
      perTenant: true,
      // `concurrency` does not reach the runs of a fan-out; two runs of one tenant would work through the same people.
      maxPerTenant: { limit: 1, onLimit: "defer" },
      handler: (_payload, ctx) => sendBroadcasts(ctx),
    });
    // Not per tenant: the fan-out leaves out closed tenants, whose results must outlive the log as well.
    r.job({
      name: "settle-results",
      priority: BROADCAST_JOB_PRIORITY,
      trigger: { cron: "40 1 * * *" },
      concurrency: "skip",
      handler: (_payload, ctx) => settleBroadcastResults(ctx),
    });

    registerBroadcastScreens(r);
    r.translations({ keys: BROADCASTS_I18N });
  });
}
