import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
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

export function collectedMailHoursOf(registry: Registry): readonly number[] {
  return (
    findExtensionOptions(registry, DELIVERY_COLLECTED_HOURS_EXTENSION, isCollectedHoursOptions)
      ?.hours ?? DEFAULT_COLLECTED_MAIL_HOURS
  );
}
