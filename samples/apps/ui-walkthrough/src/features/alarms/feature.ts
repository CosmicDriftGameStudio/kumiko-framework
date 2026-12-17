import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { toKeyFirst } from "../translations";
import { alarmsTranslations } from "./i18n";

const OUTAGE_TIME_TO_LIVE_MINUTES = 30;

export const alarmsFeature = defineFeature("alarms", (r) => {
  r.requires({ features: ["delivery", "channel-in-app"] });

  r.translations({ keys: toKeyFirst(alarmsTranslations) });

  r.notification({
    name: "outage",
    catalog: {
      kind: "alarm",
      category: "outage",
      channels: { inApp: "on", push: "on" },
      timeToLiveMinutes: OUTAGE_TIME_TO_LIVE_MINUTES,
      sound: true,
    },
    templates: {
      inApp: () => ({
        title: "Ausgefallen",
        body: "Etwas ist ausgefallen und braucht dich sofort.",
      }),
      push: () => ({
        title: "Ausgefallen",
        body: "Etwas ist ausgefallen und braucht dich sofort.",
      }),
    },
  });
});
