import type { ConfigEditAction } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { dispatcherErrorText } from "./write-failed-error.ts";

type Outcome = { readonly tone: "success" | "error"; readonly text: string };

function successTextOf(
  action: ConfigEditAction,
  data: unknown,
  translate: (key: string, params?: Readonly<Record<string, unknown>>) => string,
): string | undefined {
  const withValue = action.successMessageWithValue;
  const value =
    withValue !== undefined && typeof data === "object" && data !== null
      ? Reflect.get(data, withValue.resultField)
      : undefined;
  if (withValue !== undefined && typeof value === "string" && value !== "") {
    return translate(withValue.message, { value });
  }
  return action.successMessage === undefined ? undefined : translate(action.successMessage);
}

// The outcome stays under the button instead of a toast: the sentence says what to check next and has to be there until the person has done it.
// Calls the handler with `{}` and never touches the form: the button waits for a saved form so
// the handler works on what is stored, not on what is typed.
export function ConfigEditActionRow({
  action,
  dirty,
  translate,
}: {
  readonly action: ConfigEditAction;
  readonly dirty: boolean;
  readonly translate?: (key: string, params?: Readonly<Record<string, unknown>>) => string;
}): ReactNode {
  const { Field, Button, Banner, Text, Grid } = usePrimitives();
  const t = useTranslation();
  const translateKey = translate ?? t;
  const dispatcher = useDispatcher();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // An outcome describes the stored values; once the form is edited it must not return after saving.
  if (dirty && outcome !== null) setOutcome(null);

  const run = async (): Promise<void> => {
    setBusy(true);
    setOutcome(null);
    try {
      const result = await dispatcher.write(action.handler, {});
      if (!result.isSuccess) {
        setOutcome({ tone: "error", text: dispatcherErrorText(result.error, translateKey) });
      } else {
        const text = successTextOf(action, result.data, translateKey);
        if (text !== undefined) setOutcome({ tone: "success", text });
      }
    } catch {
      setOutcome({ tone: "error", text: translateKey("kumiko.form.error.generic") });
    } finally {
      setBusy(false);
    }
  };

  const saveFirst = translateKey("kumiko.configEdit.action.saveFirst");
  return (
    <Field
      id={`config-edit-action-${action.id}`}
      label={translateKey(action.label)}
      layout="row"
      {...(action.description !== undefined && { description: translateKey(action.description) })}
      testId={`config-edit-action-${action.id}`}
    >
      <Grid columns="auto">
        <Button
          type="button"
          variant="secondary"
          disabled={dirty || busy}
          loading={busy}
          title={translateKey(action.buttonLabel)}
          disabledReason={dirty ? saveFirst : undefined}
          onClick={run}
          testId={`config-edit-action-${action.id}-button`}
        >
          {translateKey(action.buttonLabel)}
        </Button>
      </Grid>
      {dirty && (
        <Text variant="small" testId={`config-edit-action-${action.id}-hint`}>
          {saveFirst}
        </Text>
      )}
      {outcome !== null && (
        <Banner
          variant={outcome.tone === "error" ? "error" : "info"}
          testId={`config-edit-action-${action.id}-outcome`}
        >
          {outcome.text}
        </Banner>
      )}
    </Field>
  );
}
