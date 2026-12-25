import type { ActionFormFillOnChange } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { useCallback, useEffect, useRef, useState } from "react";
import { evalRowExtractor } from "../app/row-actions.ts";
import { useOptionalDispatcher } from "../context/dispatcher-context.tsx";
import type { FormController, FormValues } from "../headless/index.ts";

function isBlank(value: unknown): boolean {
  return (
    value === undefined || value === null || (typeof value === "string" && value.trim() === "")
  );
}

export type FillOnChangeState = {
  /** Query answers not applied because the user had edited the field. */
  readonly held: Readonly<Record<string, string>> | undefined;
  readonly failed: boolean;
  readonly applyHeld: () => void;
};

export function useFillOnChange(
  controller: Pick<FormController<FormValues>, "getSnapshot" | "setValues">,
  values: Readonly<Record<string, unknown>>,
  config: ActionFormFillOnChange | undefined,
): FillOnChangeState {
  const dispatcher = useOptionalDispatcher();
  const [held, setHeld] = useState<Record<string, string> | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const lastFilled = useRef<Record<string, string>>({});
  const payload = config === undefined ? {} : evalRowExtractor(config.params, values);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const params = Object.values(payload);
  // A string key so the effect only reruns when a triggering value really changes.
  const requestKey =
    params.length === 0 || params.some(isBlank) ? undefined : JSON.stringify(payload);

  const write = useCallback(
    (patch: Readonly<Record<string, string>>): void => {
      Object.assign(lastFilled.current, patch);
      controller.setValues(patch);
    },
    [controller],
  );

  useEffect(() => {
    setHeld(undefined);
    setFailed(false);
    // skip: nothing to fill, or a triggering field is still empty
    if (config === undefined || requestKey === undefined || dispatcher === undefined) return;
    const ctrl = new AbortController();
    void dispatcher
      .query<unknown>(config.query, payloadRef.current, { signal: ctrl.signal })
      .then((result) => {
        if (ctrl.signal.aborted) return;
        if (!result.isSuccess) {
          setFailed(true);
          return;
        }
        const current = controller.getSnapshot().values;
        const patch: Record<string, string> = {};
        const kept: Record<string, string> = {};
        for (const [field, resultKey] of Object.entries(config.fields)) {
          const next = propertyOf(result.data, resultKey);
          if (typeof next !== "string") continue;
          const value = current[field];
          const untouched = isBlank(value) || value === next || value === lastFilled.current[field];
          if (untouched) patch[field] = next;
          else kept[field] = next;
        }
        write(patch);
        setHeld(Object.keys(kept).length === 0 ? undefined : kept);
      });
    return () => ctrl.abort();
  }, [requestKey, config, dispatcher, controller, write]);

  const applyHeld = useCallback((): void => {
    if (held !== undefined) write(held);
    setHeld(undefined);
  }, [held, write]);

  return { held, failed, applyHeld };
}
