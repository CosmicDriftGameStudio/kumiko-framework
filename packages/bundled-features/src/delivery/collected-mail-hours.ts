import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { collectRendererPlugins } from "../renderer-foundation/index.ts";
import { findExtensionOptions } from "../shared/index.ts";
import { DEFAULT_COLLECTED_MAIL_HOURS } from "./constants.ts";

// The delivery feature publishes its configured collection hours here, so the send gate, the
// footer and the unsubscribe handlers (which only see the registry) judge "collected" with the
// same hours as the settings and the collecting job.
export const DELIVERY_COLLECTED_HOURS_EXTENSION = "deliveryCollectedMailHours" as const;

type CollectedHoursOptions = { readonly hours: readonly number[] };

declare module "@cosmicdrift/kumiko-framework/engine" {
  interface KumikoExtensionOptionsMap {
    [DELIVERY_COLLECTED_HOURS_EXTENSION]: CollectedHoursOptions;
  }
}

function isCollectedHoursOptions(candidate: unknown): candidate is CollectedHoursOptions {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    "hours" in candidate &&
    Array.isArray(candidate.hours)
  );
}

// The collected mail is a stored template: without a mail renderer nobody could build it, so the
// choice is not offered and an older stored choice sends at once.
export function collectedMailHoursOf(registry: Registry): readonly number[] {
  const canRenderMail = collectRendererPlugins(registry).some((plugin) =>
    plugin.kinds.includes("mail"),
  );
  return canRenderMail ? collectionScheduleOf(registry) : [];
}

// The configured hours for showing the next collection time, whether or not the app offers it.
export function collectionScheduleOf(registry: Registry): readonly number[] {
  return (
    findExtensionOptions(registry, DELIVERY_COLLECTED_HOURS_EXTENSION, isCollectedHoursOptions)
      ?.hours ?? DEFAULT_COLLECTED_MAIL_HOURS
  );
}
