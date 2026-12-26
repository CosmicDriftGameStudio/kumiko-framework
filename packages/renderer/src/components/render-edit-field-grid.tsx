import { type ComponentType, Fragment, type ReactNode } from "react";
import type { EditFieldViewModel, FormValues } from "../headless/index.ts";
import type { StatusBadgeProps } from "../primitives.tsx";
import { statusToneForOptionTone } from "../status-tone.ts";
import { fieldCellWidth, GridCellForField } from "./grid-cell-for-field.tsx";
import { RenderEditActionButton } from "./render-edit-action-button.tsx";
import { fieldApprovalAppendix, isApprovalLockedField } from "./render-edit-field-approval.tsx";
import { liveFieldAppendix, liveTakenOverMark } from "./render-edit-live.tsx";
import type {
  FieldsSection,
  RenderEditModel,
  ResolvedRenderEditProps,
} from "./render-edit-render-model.ts";

type AppendixProps = Pick<
  ResolvedRenderEditProps<FormValues>,
  "labelAppendix" | "fieldAppendix" | "fieldAppendixPlacement" | "fieldDescription"
>;

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function declaredBadge(
  field: EditFieldViewModel,
  values: Readonly<Record<string, unknown>>,
  StatusBadge: ComponentType<StatusBadgeProps>,
): ReactNode {
  if (field.badge === undefined) return undefined;
  const text = "label" in field.badge ? field.badge.label : nonEmptyText(values[field.badge.field]);
  if (text === undefined) return undefined;
  return (
    <StatusBadge
      value={text}
      tone={statusToneForOptionTone(field.badge.tone) ?? "muted"}
      testId={`field-badge-${field.field}`}
    />
  );
}

export function appendixCellProps(
  props: AppendixProps,
  field: EditFieldViewModel,
  values: Readonly<Record<string, unknown>>,
  StatusBadge: ComponentType<StatusBadgeProps>,
) {
  const { labelAppendix, fieldAppendix, fieldAppendixPlacement, fieldDescription } = props;
  const fieldName = field.field;
  const badge = declaredBadge(field, values, StatusBadge);
  // The form-wide appendix answers per field; a field it has nothing for keeps its declared badge,
  // and a field it does answer for (e.g. a required mark) shows the declared badge next to it.
  const formAppendix = labelAppendix?.(fieldName);
  const appendix =
    formAppendix !== undefined && badge !== undefined ? (
      <>
        {formAppendix}
        {badge}
      </>
    ) : (
      (formAppendix ?? badge)
    );
  const hint = field.hintField !== undefined ? nonEmptyText(values[field.hintField]) : undefined;
  const declaredDescription = fieldDescription?.(fieldName, values);
  return {
    ...(appendix !== undefined && { labelAppendix: appendix }),
    ...(fieldAppendix !== undefined && { fieldAppendix: fieldAppendix(fieldName) }),
    ...(fieldAppendixPlacement !== undefined && { appendixPlacement: fieldAppendixPlacement }),
    ...((declaredDescription ?? hint) !== undefined && {
      description: declaredDescription ?? hint,
    }),
  };
}

// Multi-line and wide kinds (textarea, lists, files) take the whole row of a facts grid; a plain
// read-only text would also count as full width, so the width is asked as if the field were editable.
function spanLongValue(field: EditFieldViewModel, columns: number): EditFieldViewModel {
  if (field.span !== undefined || fieldCellWidth({ ...field, readOnly: false }) !== "full") {
    return field;
  }
  return { ...field, span: columns };
}

function fieldCopyButton<TValues extends FormValues, TCtx>(
  { engine: { state, form } }: RenderEditModel<TValues, TCtx>,
  field: EditFieldViewModel,
): ReactNode {
  // The raw value of number, money and select fields differs from the displayed text (minor units, option keys).
  if (field.copyable !== true || !field.readOnly || field.type !== "text") return undefined;
  const text = nonEmptyText(form.snapshot.values[field.field]);
  if (text === undefined) return undefined;
  const { CopyButton } = state.primitives;
  return (
    <CopyButton
      key={`copy-${field.field}`}
      text={text}
      label={state.translate("kumiko.copy.copy")}
      copiedLabel={state.translate("kumiko.copy.copied")}
      variant="secondary"
      className="min-h-8"
      testId={`field-copy-${field.field}`}
    />
  );
}

function fieldValueActions<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  field: EditFieldViewModel,
): ReactNode {
  const { props, state } = model.engine;
  const { Button, Dialog } = state.primitives;
  const buttons =
    field.actions === undefined || field.actions.length === 0
      ? []
      : (props.buildSectionActions?.(field.actions, { declaredIconsOnly: true }) ?? []).map(
          (action) => (
            <RenderEditActionButton
              key={action.id}
              action={action}
              Button={Button}
              Dialog={Dialog}
              onError={state.setActionError}
            />
          ),
        );
  const copyButton = fieldCopyButton(model, field);
  const all = copyButton === undefined ? buttons : [...buttons, copyButton];
  return all.length === 0 ? undefined : all;
}

// What the form itself adds to the field's own appendix: a pending approval and a colleague's change.
function extendedAppendixProps<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  field: EditFieldViewModel,
  appendix: ReturnType<typeof appendixCellProps>,
) {
  const approvalAppendix = fieldApprovalAppendix(model, field);
  const liveAppendix = liveFieldAppendix(model, field);
  const takenOverMark = liveTakenOverMark(model, field);
  return {
    ...(takenOverMark !== undefined && {
      labelAppendix: (
        <>
          {takenOverMark}
          {appendix.labelAppendix}
        </>
      ),
    }),
    ...((approvalAppendix !== undefined || liveAppendix !== undefined) && {
      fieldAppendix: (
        <>
          {appendix.fieldAppendix}
          {approvalAppendix}
          {liveAppendix}
        </>
      ),
      appendixPlacement: "below-control" as const,
    }),
  };
}

export function createFieldCellRenderer<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  section: FieldsSection,
  columns: number,
  flows: boolean,
  facts: boolean,
): (field: EditFieldViewModel) => ReactNode {
  const { props, state, form } = model.engine;
  const { snapshot } = form;
  const { GridCell } = state.primitives;
  const { isSettingsList, isCreate } = model.footer;
  const { disabled } = props;
  // Only a stored record can be "changed"; a new entry or an action is just filled in.
  const showsChangedMarker =
    props.markChangedFields || (!isCreate && props.actionFormScreenQn === undefined);
  const clearErrorsAndValidate = (fieldName: string): void => {
    form.clearErrorsOnInput(fieldName);
    if (props.validateOnChange === true && form.hasLeftField(fieldName)) {
      form.controller.validate([fieldName]);
    }
  };
  return (rawField) => {
    const field = facts ? spanLongValue(rawField, columns) : rawField;
    const appendix = appendixCellProps(props, field, snapshot.values, state.primitives.StatusBadge);
    const valueActions = fieldValueActions(model, field);
    return (
      <GridCellForField
        key={field.field}
        {...(valueActions !== undefined && { valueActions })}
        {...lockedFieldCellProps(model, field, disabled)}
        columns={columns}
        {...(!isSettingsList && flows && { flow: true })}
        {...(isSettingsList && {
          layout: "row" as const,
        })}
        issues={snapshot.errors[field.field]}
        {...(props.validateOnChange === true && {
          onFieldBlur: () => form.markFieldLeft(field.field),
        })}
        onChange={(v) => {
          model.setFieldUntyped(field.field, v);
          clearErrorsAndValidate(field.field);
        }}
        {...(props.seedQueryOptionDefaults === true && {
          onSuggest: (value: string) => {
            form.controller.seedField(field.field, value);
            form.clearErrorsOnInput(field.field);
          },
        })}
        GridCell={GridCell}
        featureName={props.featureName}
        {...appendix}
        {...extendedAppendixProps(model, field, appendix)}
        allIssues={snapshot.errors}
        valueDisplay={props.valueDisplay}
        row={snapshot.values}
        {...(disabled && { fillDisabled: true })}
        {...(props.hideSectionTitles !== true &&
          section.title !== undefined && { sectionTitle: section.title })}
        {...(showsChangedMarker &&
          field.field in snapshot.changes &&
          !isFirstAnswer(field, snapshot.initial) && { changed: true })}
      />
    );
  };
}

// A choice nobody made before is answered, not changed.
function isFirstAnswer(field: EditFieldViewModel, initial: FormValues): boolean {
  return field.type === "select" && (initial[field.field] ?? "") === "";
}

// A field locked only by a pending approval keeps the cell it has while editable; a disabled form
// shows every field read-only.
function lockedFieldCellProps<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  field: EditFieldViewModel,
  disabled: boolean,
): { readonly field: EditFieldViewModel; readonly keepsEditableWidth?: true } {
  if (disabled) return { field: { ...field, readOnly: true } };
  if (field.readOnly || !isApprovalLockedField(model, field.field)) return { field };
  return { field: { ...field, readOnly: true }, keepsEditableWidth: true };
}

// Shown in the "did you send it?" dialog of a mailto form instead.
function isConfirmField<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  field: EditFieldViewModel,
): boolean {
  return model.engine.props.mailto?.confirmFields?.includes(field.field) === true;
}

// The flow layout sizes each field by its type and ignores `columns`; a section opts out with
// `flow: false` to get equal grid cells instead. A drawer stacks a flow layout, so there a section
// declaring columns gets the grid too.
function usesFlowLayout<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  section: FieldsSection,
  facts: boolean,
  declaredColumns: number,
): boolean {
  if (model.engine.state.insideDrawer && declaredColumns > 1) return false;
  return model.titles.usesFieldFlow && !facts && section.flow !== false;
}

// Read-only text values with a declared column count form a label/value grid; the flow layout
// would ignore `columns` and give every value the full width. Without a declared count the
// stacked layout stays, so existing records do not reflow.
function isReadOnlyFactsGrid<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  fields: readonly EditFieldViewModel[],
  columns: number,
  columnsDeclared: boolean,
): boolean {
  return (
    columnsDeclared &&
    columns > 1 &&
    !model.footer.isSettingsList &&
    model.engine.props.valueDisplay === "text" &&
    fields.length > 0 &&
    fields.every((field) => field.readOnly)
  );
}

export function renderFieldGrid<TValues extends FormValues, TCtx>(
  model: RenderEditModel<TValues, TCtx>,
  section: FieldsSection,
  fields: readonly EditFieldViewModel[],
  columns: number,
  gridKey: string,
  columnsDeclared = false,
): ReactNode {
  const { Grid, GridCell } = model.engine.state.primitives;
  const { rowAfterField } = model.engine.props;
  const dirty = Object.keys(model.engine.form.snapshot.changes).length > 0;
  const { isSettingsList } = model.footer;
  const facts = isReadOnlyFactsGrid(model, fields, columns, columnsDeclared);
  const flows = usesFlowLayout(model, section, facts, columnsDeclared ? columns : 1);
  const renderCell = createFieldCellRenderer(model, section, columns, flows, facts);
  return (
    <Grid
      key={gridKey}
      columns={columns}
      {...(facts && { facts: true })}
      {...(isSettingsList ? { list: true } : flows && { flow: true })}
    >
      {fields
        .filter((field) => !isConfirmField(model, field))
        .map((field: EditFieldViewModel) => {
          const extraRow = rowAfterField?.(field.field, { dirty });
          // A hidden field's cell renders nothing, but a grid that wraps each child (native rows) would still draw an empty slot.
          if (extraRow === undefined) return field.visible ? renderCell(field) : null;
          return (
            <Fragment key={field.field}>
              {renderCell(field)}
              <GridCell span={columns}>{extraRow}</GridCell>
            </Fragment>
          );
        })}
    </Grid>
  );
}
