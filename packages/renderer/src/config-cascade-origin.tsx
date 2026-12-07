import type { ConfigCascadeLevel, ConfigScope } from "@cosmicdrift/kumiko-framework/engine";
import type { ReactNode } from "react";
import {
  type CascadeReading,
  CONFIG_SOURCE_LABEL_KEY,
  OWN_LEVEL_ORIGIN_KEY,
  OWN_LEVEL_ORIGIN_NO_DEFAULT_KEY,
} from "./headless/config-cascade-levels.ts";
import type { Translate } from "./headless/index.ts";

export type CascadeValueRenderer = (value: string | number | boolean) => ReactNode;

export type OriginTone = "own" | "bad" | "muted";

export function formatLevelValue(
  value: ConfigCascadeLevel["value"],
  hasValue: boolean,
  t: Translate,
  renderValue: CascadeValueRenderer | undefined,
): ReactNode {
  if (!hasValue || value === undefined) return t("kumiko.config.cascade.noValue");
  if (renderValue !== undefined) return renderValue(value);
  if (typeof value === "boolean") {
    return t(value ? "kumiko.config.cascade.on" : "kumiko.config.cascade.off");
  }
  return String(value);
}

// The fallback value can be a node (a select's option label resolved by a query), so the
// translated template is split at a marker instead of interpolated as a string.
const VALUE_MARKER = "\u0000";

function interpolateValue(template: string, value: ReactNode): ReactNode {
  const markerIndex = template.indexOf(VALUE_MARKER);
  if (markerIndex === -1) return template;
  return (
    <>
      {template.slice(0, markerIndex)}
      {value}
      {template.slice(markerIndex + VALUE_MARKER.length)}
    </>
  );
}

export function originOf(
  reading: CascadeReading,
  options: {
    readonly screenScope: ConfigScope;
    readonly required?: boolean | undefined;
    readonly renderValue?: CascadeValueRenderer | undefined;
  },
  t: Translate,
): { readonly text: ReactNode; readonly tone: OriginTone } {
  const { screenScope, required, renderValue } = options;
  if (reading.hasOverride) {
    const fallback = reading.fallbackLevel;
    if (fallback === undefined || fallback.value === "") {
      return { text: t(OWN_LEVEL_ORIGIN_NO_DEFAULT_KEY[screenScope]), tone: "own" };
    }
    const shown = formatLevelValue(fallback.value, true, t, renderValue);
    const template = t(OWN_LEVEL_ORIGIN_KEY[screenScope], { value: VALUE_MARKER });
    return { text: interpolateValue(template, shown), tone: "own" };
  }
  if (reading.active === undefined || reading.isUnset) {
    return required === true
      ? { text: t("kumiko.config.cascade.notSetRequired"), tone: "bad" }
      : { text: t("kumiko.config.cascade.noValue"), tone: "muted" };
  }
  const text =
    screenScope === "system"
      ? t(CONFIG_SOURCE_LABEL_KEY[reading.active.badgeSource])
      : t("kumiko.config.cascade.origin.default");
  return { text, tone: "muted" };
}
