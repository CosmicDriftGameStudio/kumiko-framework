import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

export const privacyOpsFeature = defineFeature("privacy-ops", (r) => {
  r.requires({ features: ["user-data-rights"] });
  r.translations({
    keys: { "privacy-ops:nav.downloadAttempts": { en: "Download attempts" } },
  });
  r.nav({
    id: "download-attempts",
    label: "privacy-ops:nav.downloadAttempts",
    // qualified screen name: <feature>:screen:<id>
    screen: "user-data-rights:screen:download-attempt-list",
    access: { roles: ["SystemAdmin"] },
    order: 90,
  });
});
