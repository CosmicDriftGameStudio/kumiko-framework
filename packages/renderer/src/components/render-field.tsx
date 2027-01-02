import { isFormatSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentType, ReactNode } from "react";
import { createContext, useContext } from "react";
import { fileIdsOf } from "../file-ids-of.ts";
import type { EditFieldViewModel, FieldIssue } from "../headless/index.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import { type FieldProps, type TextProps, usePrimitives } from "../primitives.tsx";
import { HideRequiredMarkerContext } from "../required-marker-context.ts";
import { RemovedFiles } from "./removed-files.tsx";
import { listPrintsOwnIssues, renderControl } from "./render-field-control.tsx";
import { inputId, useFieldIdScope } from "./render-field-meta.ts";
import { TextChips } from "./render-field-text-chips.tsx";

// RenderField translates an EditFieldViewModel into a primitives tree.
// Raw HTML is excluded; all presentation decisions (label position,
// error layout, input styling) belong to the primitives implementation.
//
// The field.type → input-kind mapping (render-field-input.tsx) is
// domain logic (EntityDefinition field type), not presentation.

// `hideLabel` is not part of EditFieldViewModel/EntityEditScreenDefinition (no
// schema slot); the section renderer sets it for an embedded list whose label
// repeats the section title.
export type RenderFieldProps = {
  readonly field: EditFieldViewModel;
  readonly issues?: readonly FieldIssue[];
  readonly onChange: (val: unknown) => void;
  /** Seeds an empty optionsQuery select with the query's default row as a baseline
   *  value (not a change). Only set where that is wanted (actionForm). */
  readonly onSuggest?: (value: string) => void;
  /** Relevant only for type:"reference": the feature name for the lookup
   *  query QN (`<feature>:query:<refEntity>:list`). Other field types
   *  ignore this prop. */
  readonly featureName?: string;
  /** Optional content rendered after the label (for example,
   *  ConfigSourceBadge). */
  readonly labelAppendix?: ReactNode;
  /** Optional content rendered after the input (for example,
   *  ConfigCascade). */
  readonly fieldAppendix?: ReactNode;
  readonly appendixPlacement?: FieldProps["appendixPlacement"];
  readonly description?: ReactNode;
  readonly status?: FieldProps["status"];
  /** Flat issues-by-path map (FormSnapshot.errors) — only relevant for
   *  type:"embedded" with embeddedListCells, to bucket row-/cell-issues
   *  (`${field}.${rowIndex}` / `${field}.${rowIndex}.${cellField}`).
   *  Other field types ignore this prop. */
  readonly allIssues?: Readonly<Record<string, readonly FieldIssue[]>>;
  /** "form" (default) renders every field as its editable Input, disabled
   *  when `field.readOnly` — unchanged behavior. "text" renders a
   *  `field.readOnly` field as plain text instead (projectionDetail's read
   *  view); editable fields are untouched by this prop either way. */
  readonly valueDisplay?: "form" | "text";
  /** Current form values, keyed by field name. Consulted when
   *  `field.renderer` resolves to a `{ react: { __component } }` registry
   *  component (passed through as `ColumnRendererProps.row`, same contract
   *  as list-column renderers), and to resolve a `type: "number"`
   *  field's sibling-field `unit`. Omitted → falls back to a single-key
   *  `{ [field.field]: field.value }` row. */
  readonly row?: Readonly<Record<string, unknown>>;
  /** Marks the field as modified against the loaded record (edit mode only). */
  readonly changed?: boolean;
  readonly layout?: FieldProps["layout"];
  readonly accent?: boolean;
  /** The surrounding form is locked as a whole: the fill button stays visible
   *  but inert, unlike a single readOnly field whose fill button keeps working. */
  readonly fillDisabled?: boolean;
  /** Label stays for screen readers only (sr-only). */
  readonly hideLabel?: boolean;
  /** Buttons rendered right beside the value, in the same row (wrapping). */
  readonly valueActions?: ReactNode;
};

function typedLengthOf(field: EditFieldViewModel): number {
  return typeof field.value === "string" ? field.value.length : 0;
}

const LENGTH_COUNTER_VISIBLE_FROM_RATIO = 0.8;

function lengthCounter(
  field: EditFieldViewModel,
  maximum: number | undefined,
  Text: ComponentType<TextProps>,
): ReactNode {
  if (maximum === undefined) return null;
  const typedLength = typedLengthOf(field);
  if (typedLength < maximum * LENGTH_COUNTER_VISIBLE_FROM_RATIO) return null;
  return (
    <Text variant={typedLength > maximum ? "error" : "small"}>
      {typedLength} / {maximum}
    </Text>
  );
}

const TOO_BIG_I18N_KEY = "errors.validation.too_big";

// The length counter only belongs to an editable text the person types into.
function lengthLimitOf(field: EditFieldViewModel): number | undefined {
  const isTyped = field.type === "text" || field.type === "longText";
  const isPlainInput = field.editor !== "document" && field.writeOnly !== true;
  return isTyped && !field.readOnly && field.renderer === undefined && isPlainInput
    ? field.maxLength
    : undefined;
}

// Flags an overlong value while typing; the save-time issue says the same, so it is not added twice.
function withLengthIssue(
  issues: readonly FieldIssue[] | undefined,
  field: EditFieldViewModel,
  maximum: number | undefined,
): readonly FieldIssue[] | undefined {
  const isOver = maximum !== undefined && typedLengthOf(field) > maximum;
  if (
    maximum === undefined ||
    !isOver ||
    issues?.some((issue) => issue.i18nKey === TOO_BIG_I18N_KEY)
  )
    return issues;
  const tooBig: FieldIssue = {
    path: field.field,
    code: "too_big",
    i18nKey: TOO_BIG_I18N_KEY,
    params: { maximum },
  };
  return [...(issues ?? []), tooBig];
}

// A file field with actions and a file shows as one bordered box; without a file it is a dash beside the action.
function holdsFile(field: EditFieldViewModel): boolean {
  const renderer = field.renderer;
  return isFormatSpec(renderer) && renderer.format === "file" && fileIdsOf(field.value).length > 0;
}

// `fieldIcons={false}` on a form drops every prefix icon, derived ones included.
const FieldIconsHiddenContext = createContext(false);
export const FieldIconsHiddenProvider = FieldIconsHiddenContext.Provider;

type FieldOptionalPropsInput = Pick<
  RenderFieldProps,
  | "issues"
  | "labelAppendix"
  | "fieldAppendix"
  | "appendixPlacement"
  | "description"
  | "status"
  | "changed"
  | "layout"
  | "accent"
  | "hideLabel"
> & { readonly printsIssues: boolean };

type FieldOptionalProps = Partial<
  Pick<
    FieldProps,
    | "issues"
    | "labelAppendix"
    | "fieldAppendix"
    | "appendixPlacement"
    | "description"
    | "status"
    | "changed"
    | "layout"
    | "accent"
    | "hideLabel"
  >
>;

function fieldOptionalProps({
  issues,
  printsIssues,
  labelAppendix,
  fieldAppendix,
  appendixPlacement,
  description,
  status,
  changed,
  layout,
  accent,
  hideLabel,
}: FieldOptionalPropsInput): FieldOptionalProps {
  return {
    ...(issues !== undefined && printsIssues && { issues }),
    ...(labelAppendix !== undefined && { labelAppendix }),
    ...(fieldAppendix !== undefined && { fieldAppendix }),
    ...(appendixPlacement !== undefined && { appendixPlacement }),
    ...(description !== undefined && { description }),
    ...(status !== undefined && { status }),
    ...(changed === true && { changed }),
    ...(layout !== undefined && { layout }),
    ...(accent === true && { accent }),
    ...(hideLabel === true && { hideLabel }),
  };
}

export function RenderField({
  field,
  issues,
  onChange,
  onSuggest,
  featureName,
  labelAppendix,
  fieldAppendix,
  appendixPlacement,
  description,
  status,
  allIssues,
  valueDisplay = "form",
  row,
  changed,
  layout,
  accent,
  fillDisabled,
  hideLabel,
  valueActions,
}: RenderFieldProps): ReactNode {
  const { Field, FillContainer, Input, Banner, Text, JsonView, Link } = usePrimitives();
  // The app locale is required for money/date inputs; otherwise they fall back
  // to navigator.language instead of the selected app language. RenderField is
  // publicly exported and therefore requires a LocaleProvider; standalone
  // consumers and tests must wrap it (createKumikoApp does this).
  const appLocale = useLocale().locale();
  const t = useTranslation();
  const allFieldsRequired = useContext(HideRequiredMarkerContext);
  const iconless = useContext(FieldIconsHiddenContext);
  const idScope = useFieldIdScope();
  if (!field.visible) return null;

  const id = inputId(field, idScope);
  // An author-declared renderer always wins over the input widget, same as
  // the list-column path (render-list.tsx). Only takes effect once the field
  // is actually readOnly — a FormatSpec/PlatformComponent renderer has no
  // editable widget of its own, so applying it to an editable field would
  // silently make that field un-editable.
  // A fill action writes into the locked field, so that field keeps its input and button.
  const readOnlyText =
    valueDisplay === "text" &&
    field.readOnly &&
    field.renderer === undefined &&
    field.fillAction === undefined;
  const lengthLimit = lengthLimitOf(field);
  const shownIssues = withLengthIssue(issues, field, lengthLimit);
  const control = renderControl({
    field,
    id,
    hasError: shownIssues !== undefined && shownIssues.length > 0,
    onChange,
    ...(onSuggest !== undefined && { onSuggest }),
    Input,
    appLocale,
    Banner,
    Text,
    Link,
    JsonView,
    t,
    readOnlyText,
    featureName,
    allIssues,
    changed,
    iconless,
    fillDisabled,
    ...(row !== undefined && { row }),
  });
  const counter = lengthCounter(field, lengthLimit, Text);
  const appendix =
    field.textChips === undefined || field.readOnly ? (
      labelAppendix
    ) : (
      <>
        {labelAppendix}
        <TextChips field={field} chips={field.textChips} onChange={onChange} />
      </>
    );

  return (
    <Field
      id={id}
      label={field.label}
      required={
        field.required &&
        (!field.readOnly || field.fillAction !== undefined) &&
        field.type !== "boolean" &&
        !allFieldsRequired
      }
      {...fieldOptionalProps({
        issues: shownIssues,
        printsIssues: !listPrintsOwnIssues(field),
        labelAppendix: appendix,
        fieldAppendix,
        appendixPlacement,
        description,
        status,
        changed,
        layout,
        accent,
        hideLabel,
      })}
      testId={`field-${field.field}`}
    >
      {valueActions === undefined ? (
        control
      ) : (
        <FillContainer
          className={
            holdsFile(field)
              ? "w-full flex-row flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3.5"
              : "flex-row flex-wrap items-center gap-2"
          }
        >
          {holdsFile(field) ? (
            <>
              <FillContainer className="min-w-0 flex-1">{control}</FillContainer>
              <FillContainer className="flex-row flex-wrap items-center gap-2">
                {valueActions}
              </FillContainer>
            </>
          ) : (
            <>
              {control}
              {valueActions}
            </>
          )}
        </FillContainer>
      )}
      {counter}
      <RemovedFiles field={field} />
    </Field>
  );
}
