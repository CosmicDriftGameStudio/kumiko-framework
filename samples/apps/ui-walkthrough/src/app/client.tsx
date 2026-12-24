// Browser entry. Only collects the ClientFeatures (auth + tasks) and
// hands shell + clientFeatures to createKumikoApp.

import { auditClient } from "@cosmicdrift/kumiko-bundled-features/audit/web";
import { emailPasswordClient } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import { billingFoundationClient } from "@cosmicdrift/kumiko-bundled-features/billing-foundation/web";
import { channelPushClient } from "@cosmicdrift/kumiko-bundled-features/channel-push/web";
import { deliveryClient } from "@cosmicdrift/kumiko-bundled-features/delivery/web";
import { notesHistoryClient } from "@cosmicdrift/kumiko-bundled-features/notes-history/web";
import { textBlocksClient } from "@cosmicdrift/kumiko-bundled-features/template-resolver/web";
import { documentDesignerClient } from "@cosmicdrift/kumiko-document-designer/web";
import { localeDeClient } from "@cosmicdrift/kumiko-locale-de/web";
import { createKumikoApp } from "@cosmicdrift/kumiko-renderer/web";
import { alarmsClient } from "../features/alarms/web";
import { billingClient } from "../features/billing/web";
import { NoticesDevicesSummary, noticesClient } from "../features/notices/web";
import { rentalClient } from "../features/rental/web";
import { tasksClient } from "../features/tasks/web";
import { vehiclesClient } from "../features/vehicles/web";
import { AppShell } from "./shell";

createKumikoApp({
  shell: AppShell,
  clientFeatures: [
    localeDeClient(),
    emailPasswordClient(),
    auditClient(),
    tasksClient,
    rentalClient,
    vehiclesClient,
    billingClient,
    noticesClient,
    alarmsClient,
    deliveryClient({
      devicesSummary: NoticesDevicesSummary,
      recommendedTeamCategories: ["action-required"],
    }),
    channelPushClient({ appName: "Kumiko Walkthrough" }),
    billingFoundationClient(),
    notesHistoryClient(),
    textBlocksClient(),
    documentDesignerClient(),
  ],
});
