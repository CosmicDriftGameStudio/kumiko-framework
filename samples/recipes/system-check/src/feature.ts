// #region mount
import { createReadinessFeature } from "@cosmicdrift/kumiko-bundled-features/readiness";
import { defineFeature, ProbeFailure } from "@cosmicdrift/kumiko-framework/engine";

// #region screen
export const readinessFeature = createReadinessFeature({ nav: { order: 90 } });
// #endregion screen

export const createExchangeRatesFeature = (ping: () => Promise<boolean>) =>
  defineFeature("exchange-rates", (r) => {
    r.translations({
      keys: {
        "exchange-rates.probe.area": { en: "Currencies" },
        "exchange-rates.probe.label": { en: "Exchange rate service" },
        "exchange-rates.probe.up": { en: "The service answers" },
        "exchange-rates.probe.down": { en: "The service does not answer" },
      },
    });
    // #region probe
    r.probe({
      name: "rate-service",
      scope: "tenant",
      cost: "free",
      area: "exchange-rates.probe.area",
      label: "exchange-rates.probe.label",
      run: async () => {
        if (!(await ping())) throw new ProbeFailure({ key: "exchange-rates.probe.down" });
        return { status: "ok", message: { key: "exchange-rates.probe.up" } };
      },
    });
    // #endregion probe
  });
// #endregion mount
