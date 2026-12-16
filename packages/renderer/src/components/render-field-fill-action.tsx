import type { FieldFillAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActionFormFacts, resolveSuccessFacts } from "../app/action-form-support.tsx";
import { evalRowExtractor } from "../app/row-actions.ts";
import { unprocessableReasonText } from "../app/write-failed-error.ts";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import type { DispatcherError, EditFieldViewModel } from "../headless/index.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import type { InputFillAction, usePrimitives } from "../primitives.tsx";

type Translate = ReturnType<typeof useTranslation>;

const NUMERIC_FIELD_TYPES: ReadonlySet<string> = new Set(["number", "bigInt", "decimal"]);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// A text field takes a number as its string form; a numeric field takes only a
// number — a string would be sent as a wrong-typed value. A date field takes
// only an ISO yyyy-mm-dd string.
function fillValueFor(fieldType: string, result: unknown): string | number | undefined {
  if (fieldType === "date") {
    return typeof result === "string" && ISO_DATE.test(result) ? result : undefined;
  }
  if (NUMERIC_FIELD_TYPES.has(fieldType)) return typeof result === "number" ? result : undefined;
  if (typeof result === "string") return result;
  return typeof result === "number" ? String(result) : undefined;
}

// A business failure carries its own i18n key (or an unprocessable reason slug); anything the
// bundle cannot translate keeps the generic text.
export function failureText(
  error: DispatcherError,
  t: Translate,
  fallbackKey = "kumiko.field.fillAction.failed",
): string {
  const reasonText = unprocessableReasonText(error, t);
  if (reasonText !== undefined) return reasonText;
  const translated = typeof error.i18nKey === "string" ? t(error.i18nKey, error.i18nParams) : "";
  return translated !== "" && translated !== error.i18nKey ? translated : t(fallbackKey);
}

// Owns the query state of a fill button. A separate component because RenderField
// returns early for hidden fields and the dispatcher hook must not be conditional.
export function FillActionControl({
  field,
  fillAction,
  row,
  onChange,
  disabled,
  Banner,
  renderControl,
}: {
  readonly field: EditFieldViewModel;
  readonly fillAction: FieldFillAction;
  readonly row: Readonly<Record<string, unknown>>;
  readonly onChange: (value: unknown) => void;
  readonly disabled: boolean;
  readonly Banner: ReturnType<typeof usePrimitives>["Banner"];
  readonly renderControl: (fill: InputFillAction) => ReactNode;
}): ReactNode {
  const dispatcher = useOptionalDispatcher();
  const t = useTranslation();
  const locale = useLocale().locale();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [filled, setFilled] = useState<{
    readonly value: string | number;
    readonly data: unknown;
  } | null>(null);
  // A newer click or an unmount cancels the in-flight query so a late answer
  // cannot overwrite a value the user has since typed.
  const activeRun = useRef<AbortController | null>(null);
  useEffect(() => () => activeRun.current?.abort(), []);

  const run = async (): Promise<void> => {
    if (dispatcher === undefined) {
      setFailure(t("kumiko.field.fillAction.failed"));
      return;
    }
    activeRun.current?.abort();
    const ctrl = new AbortController();
    activeRun.current = ctrl;
    setBusy(true);
    setFailure(null);
    const payload = fillAction.params === undefined ? {} : evalRowExtractor(fillAction.params, row);
    const result = await dispatcher.query<unknown>(fillAction.query, payload, {
      signal: ctrl.signal,
    });
    if (ctrl.signal.aborted) return;
    setBusy(false);
    if (!result.isSuccess) {
      setFilled(null);
      setFailure(failureText(result.error, t));
      return;
    }
    const value = fillValueFor(field.type, propertyOf(result.data, fillAction.field));
    if (value === undefined) {
      setFailure(t("kumiko.field.fillAction.failed"));
      return;
    }
    setFilled({ value, data: result.data });
    onChange(value);
  };

  const currentValue = row[field.field];
  const shownFacts =
    filled !== null && String(currentValue ?? "") === String(filled.value)
      ? resolveSuccessFacts(fillAction.facts, filled.data, t, locale)
      : [];

  return (
    <>
      {renderControl({
        label: fillAction.label,
        onPress: () => void run(),
        busy,
        disabled,
        testId: `field-fill-${field.field}`,
      })}
      {failure !== null && (
        <Banner variant="error" testId={`field-fill-error-${field.field}`}>
          {failure}
        </Banner>
      )}
      {shownFacts.length > 0 && (
        <ActionFormFacts facts={shownFacts} testIdPrefix={`field-fill-fact-${field.field}`} />
      )}
    </>
  );
}
