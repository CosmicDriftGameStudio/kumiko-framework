import type { FieldCodeRequest } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import type { EditFieldViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import type { InputFillAction, usePrimitives } from "../primitives.tsx";
import { failureText } from "./render-field-fill-action.tsx";

const CODE_REQUEST_FAILED_KEY = "kumiko.field.codeRequest.failed";

// Owns the request state of a "send code" button. A separate component because RenderField
// returns early for hidden fields and the dispatcher hook must not be conditional.
export function CodeRequestControl({
  field,
  codeRequest,
  onSetField,
  disabled,
  Banner,
  Text,
  renderControl,
}: {
  readonly field: EditFieldViewModel;
  readonly codeRequest: FieldCodeRequest;
  readonly onSetField: (fieldName: string, value: unknown) => void;
  readonly disabled: boolean;
  readonly Banner: ReturnType<typeof usePrimitives>["Banner"];
  readonly Text: ReturnType<typeof usePrimitives>["Text"];
  readonly renderControl: (fill: InputFillAction) => ReactNode;
}): ReactNode {
  const dispatcher = useOptionalDispatcher();
  const t = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // The ref blocks a second click in the same tick, before `busy` has re-rendered; the abort on
  // unmount keeps a late answer from writing into a form that is gone.
  const activeRun = useRef<AbortController | null>(null);
  useEffect(() => () => activeRun.current?.abort(), []);

  const run = async (): Promise<void> => {
    if (activeRun.current !== null) return;
    if (dispatcher === undefined) {
      setFailure(t(CODE_REQUEST_FAILED_KEY));
      return;
    }
    const ctrl = new AbortController();
    activeRun.current = ctrl;
    setBusy(true);
    setFailure(null);
    const result = await dispatcher.write<unknown>(
      codeRequest.handler,
      {},
      { signal: ctrl.signal },
    );
    if (ctrl.signal.aborted) return;
    activeRun.current = null;
    setBusy(false);
    if (!result.isSuccess) {
      setSent(false);
      setFailure(failureText(result.error, t, CODE_REQUEST_FAILED_KEY));
      return;
    }
    const code = propertyOf(result.data, codeRequest.resultField);
    if (typeof code !== "string" || code === "") {
      setSent(false);
      setFailure(t(CODE_REQUEST_FAILED_KEY));
      return;
    }
    onSetField(codeRequest.targetField, code);
    setSent(true);
  };

  return (
    <>
      {renderControl({
        label: codeRequest.label,
        onPress: () => void run(),
        busy,
        disabled,
        testId: `field-code-request-${field.field}`,
      })}
      {failure !== null && (
        <Banner variant="error" testId={`field-code-request-error-${field.field}`}>
          {failure}
        </Banner>
      )}
      {sent && failure === null && (
        <Text testId={`field-code-request-sent-${field.field}`}>{codeRequest.sentText}</Text>
      )}
    </>
  );
}
