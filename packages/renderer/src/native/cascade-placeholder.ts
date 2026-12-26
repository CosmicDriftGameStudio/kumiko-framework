import { createElement, Fragment, isValidElement, type ReactNode } from "react";
import { formatLevelValue, originOf } from "../config-cascade-origin.tsx";
import { type CascadeReading, readCascade } from "../headless/config-cascade-levels.ts";
import type { Translate } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { ConfigCascadeViewProps } from "../primitives.tsx";
import { NativeConfigCascadeView } from "./config-display.tsx";

// The translated sentence is split at a marker so a node value can sit inside it.
const VALUE_MARKER = "\u0000";

/**
 * "Default: <value>" with the value formatted like the field shows it; a select whose label resolves through a
 * query renders a node, which is spliced into the sentence. A system screen, whose origin names the source,
 * falls back. With no inherited level at all the cascade view's own "no value" note stays.
 */
function inheritedValueNote(
  reading: CascadeReading,
  props: ConfigCascadeViewProps,
  t: Translate,
): ReactNode {
  const level = reading.active?.level;
  if (props.screenScope === "system" || level === undefined || !level.hasValue) return undefined;
  if (level.value === undefined || level.value === "") return undefined;
  // A switch that inherits already shows the default; naming it again says nothing.
  if (typeof level.value === "boolean") return null;
  const shown = formatLevelValue(level.value, true, t, props.renderValue);
  if (typeof shown === "string") {
    return t("kumiko.config.cascade.origin.defaultValue", { value: shown });
  }
  const template = t("kumiko.config.cascade.origin.defaultValue", { value: VALUE_MARKER });
  const [before = "", after = ""] = template.split(VALUE_MARKER);
  return createElement(Fragment, null, before, shown, after);
}

/**
 * A setting that only inherits keeps its note under the field, and the note names the inherited value. The
 * field itself stays prefilled with that value, so a placeholder would never show. Undefined leaves the
 * cascade view as it is: an own override with its reset, a missing required value, or a default that cannot
 * be shown at all ("Uses the default"). Null: no note at all.
 */
export function useInheritedDefaultNote(appendix: ReactNode): ReactNode {
  const t = useTranslation();
  if (
    !isValidElement<ConfigCascadeViewProps>(appendix) ||
    appendix.type !== NativeConfigCascadeView
  ) {
    return undefined;
  }
  const { cascade, screenScope } = appendix.props;
  if (!Array.isArray(cascade?.levels)) return undefined;
  const reading = readCascade(cascade.levels, screenScope);
  const origin = originOf(reading, appendix.props, t);
  if (reading.hasOverride || origin.tone !== "muted") return undefined;
  return inheritedValueNote(reading, appendix.props, t);
}
