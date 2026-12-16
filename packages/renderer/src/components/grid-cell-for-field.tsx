import type { ReactNode } from "react";
import type { EditFieldViewModel, FieldIssue } from "../headless/index.ts";
import type { FieldCellWidth, FieldProps, usePrimitives } from "../primitives.tsx";
import { RenderField } from "./render-field.tsx";

// Extracted out of render-edit.tsx so write-form-section.tsx can reuse it
// without a circular import between the two components.
export type GridCellForFieldProps = {
  readonly field: EditFieldViewModel;
  readonly columns: number;
  readonly issues: readonly FieldIssue[] | undefined;
  readonly onChange: (value: unknown) => void;
  /** Passed through to RenderField — see RenderFieldProps.onSuggest. */
  readonly onSuggest?: (value: string) => void;
  /** Passed through to RenderField — see RenderFieldProps.onSetField. */
  readonly onSetField?: (fieldName: string, value: unknown) => void;
  readonly GridCell: ReturnType<typeof usePrimitives>["GridCell"];
  /** Passed through so Reference fields can build the correct
   *  lookup query QN (`<feature>:query:<refEntity>:list`). */
  readonly featureName: string;
  readonly labelAppendix?: ReactNode;
  readonly fieldAppendix?: ReactNode;
  readonly appendixPlacement?: FieldProps["appendixPlacement"];
  readonly description?: ReactNode;
  readonly status?: FieldProps["status"];
  /** Full issues-by-path map (FormSnapshot.errors) — passed through for
   *  embedded-list fields, which bucket row-/cell-level issues themselves. */
  readonly allIssues: Readonly<Record<string, readonly FieldIssue[]>>;
  /** Passed through to RenderField unchanged — see RenderEditProps.valueDisplay. */
  readonly valueDisplay: "form" | "text";
  /** Passed through to RenderField as `row` — see RenderFieldProps.row. */
  readonly row: Readonly<Record<string, unknown>>;
  readonly changed?: boolean;
  readonly flow?: boolean;
  readonly layout?: FieldProps["layout"];
  readonly accent?: boolean;
  /** Passed through to RenderField — see RenderFieldProps.fillDisabled. */
  readonly fillDisabled?: boolean;
  /** Title the surrounding section shows. An embedded list whose label equals it
   *  keeps its label for screen readers only, so it is not printed twice. */
  readonly sectionTitle?: string;
  /** The field is read-only only for now (a pending approval), so it keeps the cell it has while editable. */
  readonly keepsEditableWidth?: boolean;
  /** Passed through to RenderField — see RenderFieldProps.valueActions. */
  readonly valueActions?: ReactNode;
  /** Fires when focus leaves the field's cell. */
  readonly onFieldBlur?: () => void;
};

const FIELD_CELL_WIDTH_BY_TYPE: Readonly<Record<string, FieldCellWidth>> = {
  number: "number",
  decimal: "number",
  bigInt: "number",
  money: "money",
  date: "date",
  timestamp: "timestamp",
  locatedTimestamp: "timestamp",
  select: "select",
  multiSelect: "select",
  boolean: "toggle",
  longText: "full",
  embedded: "full",
  jsonb: "full",
  file: "full",
  files: "full",
  image: "full",
  images: "full",
};

const READONLY_FULL_WIDTH_TYPES: ReadonlySet<string> = new Set(["text", "uuid"]);

// Exported for unit tests.
export function fieldCellWidth(field: EditFieldViewModel): FieldCellWidth {
  if (field.span !== undefined || (field.type === "text" && field.multiline)) return "full";
  // A checkbox group is taller than an input and would push its bottom-aligned neighbours down.
  if (field.type === "multiSelect" && field.display === "checkboxes") return "full";
  // A readonly value (UUID, long code) is plain text that must not be cut at the input width.
  if (field.readOnly && READONLY_FULL_WIDTH_TYPES.has(field.type)) return "full";
  return FIELD_CELL_WIDTH_BY_TYPE[field.type] ?? "text";
}

export function GridCellForField({
  field,
  columns,
  issues,
  onChange,
  onSuggest,
  onSetField,
  GridCell,
  featureName,
  labelAppendix,
  fieldAppendix,
  appendixPlacement,
  description,
  status,
  allIssues,
  valueDisplay,
  row,
  changed,
  flow,
  layout,
  accent,
  fillDisabled,
  sectionTitle,
  keepsEditableWidth,
  valueActions,
  onFieldBlur,
}: GridCellForFieldProps): ReactNode {
  // RenderField renders nothing for a hidden field, but the GridCell around it still claims the row.
  if (!field.visible) return null;

  const hideLabel =
    sectionTitle !== undefined &&
    field.type === "embedded" &&
    field.embeddedListCells !== undefined &&
    field.label === sectionTitle;
  const effectiveSpan = field.span !== undefined ? Math.min(field.span, columns) : 1;
  return (
    <GridCell
      span={effectiveSpan}
      {...(flow === true && {
        width: fieldCellWidth(keepsEditableWidth === true ? { ...field, readOnly: false } : field),
      })}
      {...(field.hideOnNarrow === true && { hideOnNarrow: true })}
      {...(onFieldBlur !== undefined && { onFieldBlur })}
    >
      <RenderField
        field={field}
        {...(issues !== undefined && { issues })}
        onChange={onChange}
        {...(onSuggest !== undefined && { onSuggest })}
        {...(onSetField !== undefined && { onSetField })}
        featureName={featureName}
        {...(labelAppendix !== undefined && { labelAppendix })}
        {...(fieldAppendix !== undefined && { fieldAppendix })}
        {...(appendixPlacement !== undefined && { appendixPlacement })}
        {...(description !== undefined && { description })}
        {...(status !== undefined && { status })}
        allIssues={allIssues}
        valueDisplay={valueDisplay}
        row={row}
        {...(changed === true && { changed })}
        {...(layout !== undefined && { layout })}
        {...(accent === true && { accent })}
        {...(fillDisabled === true && { fillDisabled })}
        {...(hideLabel && { hideLabel })}
        {...(valueActions !== undefined && { valueActions })}
      />
    </GridCell>
  );
}
