import { isValidElement, type ReactNode } from "react";
import { originOf } from "../config-cascade-origin.tsx";
import { readCascade } from "../headless/config-cascade-levels.ts";
import { useTranslation } from "../i18n.tsx";
import type { ConfigCascadeViewProps, FieldProps } from "../primitives.tsx";
import { NativeConfigCascadeView } from "./config-display.tsx";

/**
 * A setting that only inherits ("Uses the default") is no news worth a line of its own: it becomes the grey
 * placeholder of the empty value. An own override, with its reset, or a missing required value keeps its note.
 */
export function useCascadePlaceholder(appendix: ReactNode): {
  readonly placeholder: string | undefined;
  readonly keepsNote: boolean;
} {
  const t = useTranslation();
  if (
    !isValidElement<ConfigCascadeViewProps>(appendix) ||
    appendix.type !== NativeConfigCascadeView
  ) {
    return { placeholder: undefined, keepsNote: true };
  }
  const { cascade, screenScope } = appendix.props;
  if (!Array.isArray(cascade?.levels)) return { placeholder: undefined, keepsNote: true };
  const reading = readCascade(cascade.levels, screenScope);
  const origin = originOf(reading, appendix.props, t);
  if (reading.hasOverride || origin.tone !== "muted" || typeof origin.text !== "string") {
    return { placeholder: undefined, keepsNote: true };
  }
  return { placeholder: origin.text, keepsNote: false };
}

/** The field without its inherited-state note, and the placeholder that note became. */
export function useWithoutInheritedNote(field: FieldProps): {
  readonly props: FieldProps;
  readonly placeholder: string | undefined;
} {
  const { placeholder, keepsNote } = useCascadePlaceholder(field.fieldAppendix);
  return { props: keepsNote ? field : { ...field, fieldAppendix: undefined }, placeholder };
}
