import {
  SYSTEM_REFERENCE_LABELS,
  UNRESOLVED_REFERENCE_LABEL_KEYS,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { Fragment, type ReactNode } from "react";
import { useReferenceLinkResolver } from "../app/reference-link.ts";
import {
  type CellLink,
  type EditFieldViewModel,
  EMPTY_VALUE_PLACEHOLDER,
} from "../headless/index.ts";
import { REFERENCE_COMBOBOX_LIMIT } from "../hooks/reference-limits.ts";
import { useQuery } from "../hooks/use-query.ts";
import {
  isCompleteRowPage,
  referenceOptionSource,
  referenceRowsByIdsPayload,
  storedReferenceRowsPayload,
  withUnlistedSelectedRows,
} from "../hooks/use-reference-lookup.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { ReferenceCreateDialog } from "./reference-create-dialog.tsx";
import { selectedReferenceIds, stringArrayOf } from "./render-field-values.ts";
import { useReferenceInputState } from "./use-reference-input-state.ts";

// ReferenceInput renders a searchable combobox populated by a live query for
// the referenced entity. With the default limit of 200, larger datasets miss
// the tail in the dropdown; a server-side debounced search query comes later.
//   - Display = row[refLabelField], default labelField "id".
//   - During loading, the dropdown is empty and the field is disabled.
//   - In multiple mode (field.refMultiple), value is a UUID array and the
//     combobox renders tags.
//
// Storage: the UI value is a UUID (row.id), or a UUID array in multiple mode.
// Server schema: z.uuid() or z.array(z.uuid()).
// REFERENCE_COMBOBOX_LIMIT is centralized in hooks/reference-limits.ts
// (see there for the rationale behind the default values).

export function ReferenceInput({
  field,
  id,
  hasError,
  onChange,
  Input,
  featureName,
}: {
  readonly field: EditFieldViewModel;
  readonly id: string;
  readonly hasError: boolean;
  readonly onChange: (value: unknown) => void;
  readonly Input: ReturnType<typeof usePrimitives>["Input"];
  readonly featureName: string;
}): ReactNode {
  const { Banner } = usePrimitives();
  const t = useTranslation();
  const state = useReferenceInputState(field, featureName, onChange);
  const { options, createTarget } = state;
  // Single mode uses a String/null value; multiple mode uses an array. Coerce
  // to the shape expected by the combobox so storage drift (for example, an
  // old String from the server where an array is now expected) cannot crash it.
  const baseInputProps = {
    id,
    name: field.field,
    // Disable the input during the initial load; subsequent loads show a
    // loading indicator in the popover.
    disabled: field.readOnly || (state.loading && options.length === 0),
    required: field.required,
    hasError,
    ...(field.emptyLabel !== undefined && { placeholder: field.emptyLabel }),
    options,
    onSearchChange: state.handleSearchChange,
    loading: state.loading,
    ...(createTarget !== undefined && {
      onCreate: () => state.setCreateOpen(true),
      createLabel: t("kumiko.actions.create"),
    }),
  } as const;
  const createDialog = (
    <>
      {createTarget !== undefined && (
        <ReferenceCreateDialog
          open={state.createOpen}
          onClose={() => state.setCreateOpen(false)}
          onCreated={state.handleCreated}
          featureName={state.refFeature}
          screen={createTarget.screen}
          entity={createTarget.entity}
        />
      )}
      {state.createdWithoutIdWarning && (
        <Banner variant="error">{t("kumiko.field.reference-created-no-id")}</Banner>
      )}
    </>
  );
  if (state.isMultiple) {
    const arrayValue: readonly string[] = stringArrayOf(field.value);
    return (
      <>
        <Input
          kind="combobox"
          {...baseInputProps}
          multiple
          value={arrayValue}
          onChange={(v) => onChange(v)}
        />
        {createDialog}
      </>
    );
  }
  const stringValue = field.value === undefined || field.value === null ? "" : String(field.value);
  // A set value needs a row that takes it back. It stands last and leaves while searching: Enter
  // picks the first row, which must never be the one that empties the field.
  const canClear = stringValue !== "" && field.required !== true && !state.isSearching;
  const singleOptions = canClear
    ? [...options, { value: "", label: field.emptyLabel ?? t("kumiko.field.none") }]
    : options;
  return (
    <>
      <Input
        kind="combobox"
        {...baseInputProps}
        options={singleOptions}
        value={stringValue}
        onChange={(v) => onChange(v === "" ? null : v)}
      />
      {createDialog}
    </>
  );
}

/** One referenced record of a read-only reference field; `label` stays undefined until its row resolves. */
export type ReferencePart = {
  readonly id: string;
  readonly label: string | undefined;
  readonly link: CellLink | undefined;
  /** True while the lookup for an unresolved row is still running; false once it can no longer resolve. */
  readonly pending: boolean;
};

// Resolves the referenced rows' labels via the same lookup query as ReferenceInput's combobox.
export function useReferenceParts(
  field: EditFieldViewModel,
  featureName: string,
): readonly ReferencePart[] {
  const t = useTranslation();
  const resolveReferenceLink = useReferenceLinkResolver();
  const refEntity = field.refEntity ?? "";
  const refFeature = field.refFeature ?? featureName;
  const { queryQn, labelKey } = referenceOptionSource(field, refFeature, refEntity);
  const ids = selectedReferenceIds(field);
  // An author `refOptionsQuery` keeps its capped picker page; a strict handler schema
  // that rejects `ids` then only fails the extra stored-rows query.
  const queryResult = useQuery<{
    rows: ReadonlyArray<Record<string, unknown>>;
    nextCursor?: string | null;
  }>(
    queryQn,
    field.refOptionsQuery === undefined
      ? referenceRowsByIdsPayload(ids, REFERENCE_COMBOBOX_LIMIT)
      : { limit: REFERENCE_COMBOBOX_LIMIT },
    { enabled: ids.length > 0, live: true, batch: true },
  );
  const storedResult = useQuery<{ rows: ReadonlyArray<Record<string, unknown>> }>(
    queryQn,
    storedReferenceRowsPayload(field, ids, REFERENCE_COMBOBOX_LIMIT),
    {
      enabled: field.refOptionsQuery !== undefined && ids.length > 0,
      live: true,
      batch: true,
    },
  );
  const rows = withUnlistedSelectedRows(
    queryResult.data?.rows ?? [],
    storedResult.data?.rows ?? [],
  );
  // System-scope ids (e.g. SYSTEM_TENANT_ID) never have a backing row —
  // same central fallback as useReferenceLookup (render-list.tsx), so a
  // reference field showing one on the detail path also gets a label
  // instead of the raw id.
  const systemLabel = SYSTEM_REFERENCE_LABELS[`${refFeature}:${refEntity}`];
  return ids.map((id) => {
    if (systemLabel !== undefined && (id === systemLabel.id || systemLabel.aliases?.includes(id))) {
      return { id, label: t(systemLabel.labelKey), link: undefined, pending: false };
    }
    const row = rows.find((r) => String(r["id"] ?? "") === id);
    if (row === undefined) {
      const unknownKey = UNRESOLVED_REFERENCE_LABEL_KEYS[`${refFeature}:${refEntity}`];
      const label =
        unknownKey !== undefined &&
        !queryResult.loading &&
        queryResult.error === null &&
        isCompleteRowPage(queryResult.data)
          ? t(unknownKey)
          : undefined;
      return { id, label, link: undefined, pending: queryResult.loading || storedResult.loading };
    }
    const rowLabel = row[labelKey];
    return {
      id,
      label: rowLabel === undefined || rowLabel === null ? undefined : String(rowLabel),
      link: resolveReferenceLink(refEntity, id),
      pending: false,
    };
  });
}

// Read-only text for `type: "reference"`: plain text instead of mounting an
// (unusable, disabled) combobox. An unresolved row shows its id here.
export function ReadOnlyReferenceValue({
  field,
  featureName,
}: {
  readonly field: EditFieldViewModel;
  readonly featureName: string;
}): ReactNode {
  const { Text, Link } = usePrimitives();
  const parts = useReferenceParts(field, featureName);
  if (parts.length === 0)
    return <Text testId={`field-value-${field.field}`}>{EMPTY_VALUE_PLACEHOLDER}</Text>;
  return (
    <Text testId={`field-value-${field.field}`}>
      {parts.map(({ id, label, link }, index) => (
        <Fragment key={id}>
          {index > 0 && ", "}
          {link === undefined ? (
            (label ?? id)
          ) : (
            <Link
              href={link.href}
              onPress={link.onPress}
              testId={`field-link-${field.field}-${id}`}
            >
              {label ?? id}
            </Link>
          )}
        </Fragment>
      ))}
    </Text>
  );
}
