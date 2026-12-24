import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { parseRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { referenceLabelText, type Translate } from "../headless/index.ts";
import { REFERENCE_COMBOBOX_LIMIT } from "../hooks/reference-limits.ts";
import { useQuery } from "../hooks/use-query.ts";
import {
  referenceOptionSource,
  storedReferenceRowsPayload,
  useReferenceLookup,
} from "../hooks/use-reference-lookup.ts";
import { usePrimitives } from "../primitives.tsx";
import { useNav } from "./nav.tsx";
import { lastSegment } from "./qn.ts";

type FormValueMap = Readonly<Record<string, unknown>>;

const TYPE_TO_CONFIRM_FIELD_ID = "kumiko-action-form-type-to-confirm";

export function typeToConfirmExpected(
  spec: NonNullable<ActionFormScreenDefinition["typeToConfirm"]>,
  values: FormValueMap,
): string {
  return typeof spec === "string" ? spec : String(values[spec.field] ?? "");
}

/** Input the user must fill with the exact expected text before the form can submit; reports whether the submit is still blocked. */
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
  const [typed, setTyped] = useState("");
  const expected = typeToConfirmExpected(spec, values);
  const blocked = expected === "" || typed !== expected;
  useEffect(() => {
    onBlockedChange(blocked);
    return () => onBlockedChange(false);
  }, [blocked, onBlockedChange]);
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

const MULTI_LABEL_SEPARATOR = ", ";

/** Form values with each looked-up reference id replaced by its display label; unknown ids stay.
 *  A `multiple` reference holds an id array and becomes the joined labels. */
export function withReferenceLabels(
  values: FormValueMap,
  fieldNames: readonly string[],
  labels: Readonly<Record<string, string>>,
): FormValueMap {
  const replaced: Record<string, unknown> = {};
  for (const name of fieldNames) {
    const raw = values[name];
    if (typeof raw === "string") {
      const label = labels[referenceLabelKey(name, raw)];
      if (label !== undefined) replaced[name] = label;
    } else if (Array.isArray(raw)) {
      replaced[name] = raw
        .map((id) => (typeof id === "string" ? (labels[referenceLabelKey(name, id)] ?? id) : id))
        .join(MULTI_LABEL_SEPARATOR);
    }
  }
  return { ...values, ...replaced };
}

const REFERENCE_ID_SEPARATOR = "\u0000";

function referenceIdsOf(raw: unknown): readonly string[] {
  if (typeof raw === "string") return raw === "" ? [] : [raw];
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === "string" && id !== "");
}

// A new array with the same ids must not re-run the lookup or re-report its labels.
function useStableIds(ids: readonly string[]): readonly string[] {
  const key = ids.join(REFERENCE_ID_SEPARATOR);
  return useMemo(() => (key === "" ? [] : key.split(REFERENCE_ID_SEPARATOR)), [key]);
}

type ReferenceFieldLabelProps = {
  readonly fieldName: string;
  readonly entity: string;
  readonly labelField: string;
  readonly featureName: string;
  readonly ids: readonly string[];
  readonly onLabel: (fieldName: string, id: string, label: string) => void;
};

function useReportLabels(
  fieldName: string,
  ids: readonly string[],
  labels: ReadonlyMap<string, string>,
  onLabel: ReferenceFieldLabelProps["onLabel"],
): void {
  useEffect(() => {
    for (const id of ids) {
      const label = labels.get(id);
      if (label !== undefined) onLabel(fieldName, id, label);
    }
  }, [fieldName, ids, labels, onLabel]);
}

function EntityReferenceFieldLabel({
  fieldName,
  entity,
  labelField,
  featureName,
  ids: unstableIds,
  onLabel,
}: ReferenceFieldLabelProps): null {
  const ids = useStableIds(unstableIds);
  const target = parseRefTarget(entity, featureName);
  const { map } = useReferenceLookup(target.featureName, target.entityName, labelField, ids);
  useReportLabels(fieldName, ids, map, onLabel);
  return null;
}

// A target without a readable label column answers through its `optionsQuery` (`{ id, label }` rows),
// the same source the picker uses, so help text and picker show the same name.
function OptionsQueryReferenceFieldLabel({
  fieldName,
  entity,
  labelField,
  featureName,
  optionsQuery,
  ids: unstableIds,
  onLabel,
}: ReferenceFieldLabelProps & { readonly optionsQuery: string }): null {
  const ids = useStableIds(unstableIds);
  const target = parseRefTarget(entity, featureName);
  const source = { refLabelField: labelField, refOptionsQuery: optionsQuery };
  const { queryQn, labelKey } = referenceOptionSource(
    source,
    target.featureName,
    target.entityName,
  );
  const result = useQuery<{ rows: ReadonlyArray<Record<string, unknown>> }>(
    queryQn,
    storedReferenceRowsPayload(source, ids, REFERENCE_COMBOBOX_LIMIT),
  );
  const labels = useMemo(() => {
    const byId = new Map<string, string>();
    for (const row of result.data?.rows ?? []) {
      const id = row["id"];
      const label = row[labelKey];
      if (typeof id === "string" && label !== undefined && label !== null) {
        byId.set(id, referenceLabelText(label));
      }
    }
    return byId;
  }, [result.data, labelKey]);
  useReportLabels(fieldName, ids, labels, onLabel);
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
    if (def?.type !== "reference") return null;
    const ids = referenceIdsOf(values[fieldName]);
    if (ids.length === 0) return null;
    const shared = {
      fieldName,
      entity: def.entity,
      labelField: def.labelField ?? "id",
      featureName,
      ids,
      onLabel,
    };
    return def.optionsQuery === undefined ? (
      <EntityReferenceFieldLabel key={fieldName} {...shared} />
    ) : (
      <OptionsQueryReferenceFieldLabel
        key={fieldName}
        {...shared}
        optionsQuery={def.optionsQuery}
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

/** The line under a form that leads to another screen. */
export function ActionFormLink({
  link,
  translate,
}: {
  readonly link: NonNullable<ActionFormScreenDefinition["formLink"]>;
  readonly translate: Translate;
}): ReactNode {
  const { Grid, Link, Text } = usePrimitives();
  const nav = useNav();
  const target = { screenId: lastSegment(link.screen) };
  return (
    <Grid columns="auto" tight testId="action-form-link">
      {link.prompt !== undefined && <Text variant="small">{translate(link.prompt)}</Text>}
      <Link href={nav.hrefFor(target)} onPress={() => nav.navigate(target)}>
        {translate(link.label)}
      </Link>
    </Grid>
  );
}
