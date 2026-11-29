import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { parseRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import type { Translate } from "../headless/index.ts";
import { useReferenceLookup } from "../hooks/use-reference-lookup.ts";
import { usePrimitives } from "../primitives.tsx";

type FormValueMap = Readonly<Record<string, unknown>>;

const TYPE_TO_CONFIRM_FIELD_ID = "kumiko-action-form-type-to-confirm";

export function typeToConfirmExpected(
  spec: NonNullable<ActionFormScreenDefinition["typeToConfirm"]>,
  values: FormValueMap,
): string {
  return typeof spec === "string" ? spec : String(values[spec.field] ?? "");
}

/** Input the user must fill with the exact expected text before the form can submit; reports whether the submit is still blocked. With `inputField` the user types into that form field instead and this renders no input. */
export function ActionFormTypeToConfirm({
  spec,
  values,
  translate,
  onBlockedChange,
}: {
  readonly spec: NonNullable<ActionFormScreenDefinition["typeToConfirm"]>;
  readonly values: FormValueMap;
  readonly translate: Translate;
  readonly onBlockedChange: (blocked: boolean) => void;
}): ReactNode {
  const { Field, Input } = usePrimitives();
  const [ownTyped, setTyped] = useState("");
  const expected = typeToConfirmExpected(spec, values);
  const inputField = typeof spec === "string" ? undefined : spec.inputField;
  const typed = inputField === undefined ? ownTyped : String(values[inputField] ?? "");
  const blocked = expected === "" || typed !== expected;
  useEffect(() => {
    onBlockedChange(blocked);
    return () => onBlockedChange(false);
  }, [blocked, onBlockedChange]);
  if (inputField !== undefined) return null;
  return (
    <Field
      id={TYPE_TO_CONFIRM_FIELD_ID}
      label={translate("kumiko.dialog.typeToConfirm", { value: expected })}
      testId="action-form-type-to-confirm"
    >
      <Input
        kind="text"
        id={TYPE_TO_CONFIRM_FIELD_ID}
        name="typeToConfirm"
        value={typed}
        onChange={setTyped}
        autoComplete="off"
        testId="action-form-type-to-confirm-input"
      />
    </Field>
  );
}

/** Reference fields whose value a `fieldDescriptions` placeholder reads. */
export function referencePlaceholderFields(screen: ActionFormScreenDefinition): readonly string[] {
  const names = new Set<string>();
  for (const ref of Object.values(screen.fieldDescriptions ?? {})) {
    if (typeof ref === "string" || !("params" in ref)) continue;
    for (const fieldName of Object.values(ref.params)) {
      if (screen.fields[fieldName]?.type === "reference") names.add(fieldName);
    }
  }
  return [...names];
}

export function referenceLabelKey(fieldName: string, id: string): string {
  return `${fieldName}\u0000${id}`;
}

/** Form values with each looked-up reference id replaced by its display label; unknown ids stay. */
export function withReferenceLabels(
  values: FormValueMap,
  fieldNames: readonly string[],
  labels: Readonly<Record<string, string>>,
): FormValueMap {
  const replaced: Record<string, unknown> = {};
  for (const name of fieldNames) {
    const raw = values[name];
    if (typeof raw !== "string") continue;
    const label = labels[referenceLabelKey(name, raw)];
    if (label !== undefined) replaced[name] = label;
  }
  return { ...values, ...replaced };
}

function ReferenceFieldLabel({
  fieldName,
  entity,
  labelField,
  featureName,
  id,
  onLabel,
}: {
  readonly fieldName: string;
  readonly entity: string;
  readonly labelField: string;
  readonly featureName: string;
  readonly id: string;
  readonly onLabel: (fieldName: string, id: string, label: string) => void;
}): null {
  const target = parseRefTarget(entity, featureName);
  const { map } = useReferenceLookup(target.featureName, target.entityName, labelField, [id]);
  const label = map.get(id);
  useEffect(() => {
    if (label !== undefined) onLabel(fieldName, id, label);
  }, [fieldName, id, label, onLabel]);
  return null;
}

/** Looks up the display label of every chosen reference a help-text placeholder reads and reports it; renders nothing. While the lookup runs or after it failed, the id stays in place. */
export function ReferenceLabelLoader({
  screen,
  featureName,
  values,
  onLabel,
}: {
  readonly screen: ActionFormScreenDefinition;
  readonly featureName: string;
  readonly values: FormValueMap;
  readonly onLabel: (fieldName: string, id: string, label: string) => void;
}): ReactNode {
  return referencePlaceholderFields(screen).map((fieldName) => {
    const def = screen.fields[fieldName];
    const id = values[fieldName];
    if (def?.type !== "reference" || typeof id !== "string" || id === "") return null;
    return (
      <ReferenceFieldLabel
        key={fieldName}
        fieldName={fieldName}
        entity={def.entity}
        labelField={def.labelField ?? "id"}
        featureName={featureName}
        id={id}
        onLabel={onLabel}
      />
    );
  });
}

/** State of the type-to-confirm field and the loaded reference labels of an actionForm.
 *  `extras` renders both below the form sections (undefined when the screen has neither);
 *  `resetConfirmation` clears the typed text after a successful submit, so the next submit asks again. */
export function useActionFormConfirmAndLabels(
  screen: ActionFormScreenDefinition,
  featureName: string,
  translate: Translate,
): {
  readonly confirmBlocked: boolean;
  readonly resetConfirmation: () => void;
  readonly labelledValues: (values: FormValueMap) => FormValueMap;
  readonly extras: ((values: FormValueMap) => ReactNode) | undefined;
} {
  const placeholderFields = useMemo(() => referencePlaceholderFields(screen), [screen]);
  const [confirmBlocked, setConfirmBlocked] = useState(screen.typeToConfirm !== undefined);
  const [confirmEpoch, setConfirmEpoch] = useState(0);
  const [labels, setLabels] = useState<Readonly<Record<string, string>>>({});
  const rememberLabel = useCallback((fieldName: string, id: string, label: string) => {
    setLabels((known) => ({ ...known, [referenceLabelKey(fieldName, id)]: label }));
  }, []);
  const resetConfirmation = useCallback(() => setConfirmEpoch((epoch) => epoch + 1), []);
  const labelledValues = (values: FormValueMap): FormValueMap =>
    withReferenceLabels(values, placeholderFields, labels);
  const hasExtras = screen.typeToConfirm !== undefined || placeholderFields.length > 0;
  const extras = hasExtras
    ? (values: FormValueMap): ReactNode => (
        <>
          {placeholderFields.length > 0 && (
            <ReferenceLabelLoader
              screen={screen}
              featureName={featureName}
              values={values}
              onLabel={rememberLabel}
            />
          )}
          {screen.typeToConfirm !== undefined && (
            <ActionFormTypeToConfirm
              key={confirmEpoch}
              spec={screen.typeToConfirm}
              values={values}
              translate={translate}
              onBlockedChange={setConfirmBlocked}
            />
          )}
        </>
      )
    : undefined;
  return { confirmBlocked, resetConfirmation, labelledValues, extras };
}
