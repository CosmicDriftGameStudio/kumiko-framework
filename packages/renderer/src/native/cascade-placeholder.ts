import { isValidElement, type ReactNode } from "react";
import { formatLevelValue, originOf } from "../config-cascade-origin.tsx";
import { type CascadeReading, readCascade } from "../headless/config-cascade-levels.ts";
import type { Translate } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { ConfigCascadeViewProps } from "../primitives.tsx";
import { NativeConfigCascadeView } from "./config-display.tsx";

/**
 * "Default: <value>" with the value formatted like the field shows it. A select whose label resolves through a
 * query renders a node, not a string: that case (and a system screen, whose origin names the source) falls back.
 * With no inherited level at all the cascade view's own "no value" note stays.
 */
function inheritedValueNote(
  reading: CascadeReading,
  props: ConfigCascadeViewProps,
  t: Translate,
): string | undefined {
  const level = reading.active?.level;
  if (props.screenScope === "system" || level === undefined || !level.hasValue) return undefined;
  if (level.value === undefined || level.value === "") return undefined;
  const shown = formatLevelValue(level.value, true, t, props.renderValue);
  if (typeof shown !== "string") return undefined;
  return t("kumiko.config.cascade.origin.defaultValue", { value: shown });
}

/**
 * A setting that only inherits keeps its note under the field, and the note names the inherited value. The
 * field itself stays prefilled with that value, so a placeholder would never show. Undefined leaves the
 * cascade view as it is: an own override with its reset, a missing required value, or a default that cannot
 * be written out as text ("Uses the default").
 */
export function useInheritedDefaultNote(appendix: ReactNode): string | undefined {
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
