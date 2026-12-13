import { createLifecycleMailsFeature } from "@cosmicdrift/kumiko-bundled-features/lifecycle-mails";
import {
  defineFeature,
  type FeatureDefinition,
  QnTypes,
  qn,
} from "@cosmicdrift/kumiko-framework/engine";

export const SETUP_HELP = qn("onboarding", QnTypes.notify, "setup-help");
export const UPGRADE_OFFER = qn("onboarding", QnTypes.notify, "upgrade-offer");
export const NEW_SUB_PROCESSOR = qn("onboarding", QnTypes.notify, "new-sub-processor");

// The app owns the notification types; lifecycle-mails only picks which one is due.
export const onboardingFeature = defineFeature("onboarding", (r) => {
  r.requires({ features: ["delivery"] });
  // Service mail: every owner gets it.
  r.notification({ name: "setup-help" });
  // Marketing mail: delivery sends it only to owners with an explicit opt-in and adds the
  // List-Unsubscribe link.
  r.notification({ name: "upgrade-offer", requiresOptIn: true, unsubscribe: true });
  // Contract notice: an announcement type must not carry requiresOptIn.
  r.notification({ name: "new-sub-processor" });
});

export function createOnboardingLifecycleMails(startDate: string): FeatureDefinition {
  return createLifecycleMailsFeature({
    startDate,
    appName: "Acme",
    steps: [
      { id: "setup-help", afterDays: 3, notificationType: SETUP_HELP },
      { id: "upgrade-offer", afterDays: 21, notificationType: UPGRADE_OFFER },
    ],
    announcements: [
      {
        id: "new-sub-processor",
        sendFrom: "2100-01-01",
        sendUntil: "2100-02-01",
        notificationType: NEW_SUB_PROCESSOR,
      },
    ],
  });
}
