// #region plans-feature
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

export const plansFeature = defineFeature("plans", (r) => {
  r.requires({ features: ["billing-foundation"] });
  // #region nav
  r.nav({
    id: "plans",
    label: "plans:nav.plans",
    screen: "billing-foundation:screen:billing-plans",
    access: { roles: ["TenantAdmin"] },
  });
  // #endregion nav
  r.translations({
    keys: {
      "plans:nav.plans": { en: "Plans" },
      "plan.free.label": { en: "Free" },
      "plan.free.benefit.core": { en: "1 seat" },
      "plan.pro.label": { en: "Pro" },
      "plan.pro.benefit.core": { en: "25 seats" },
    },
  });
});
// #endregion plans-feature
