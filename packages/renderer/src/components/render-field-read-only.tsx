import { type FieldRenderer, isFormatSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { ReactNode } from "react";
import { useColumnRenderer } from "../app/column-renderers.tsx";
import { extensionSectionName } from "../app/extension-sections.tsx";
import { rendererWarn } from "../dev-console.ts";
import { fileIdsOf } from "../file-ids-of.ts";
import {
  applyFormatSpec,
  type EditFieldViewModel,
  EMPTY_VALUE_PLACEHOLDER,
  isEmptyCellValue,
} from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { DISPLAY_TEXT_BY_TYPE, defaultDisplayText } from "./render-field-display-text.ts";
import { stringValue } from "./render-field-values.ts";

// A React cell that is not registered on this platform (the phone registers none) yields to the
// `native` branch when that names a format, e.g. `native: { format: "file" }`.
function nativeFormatOf(
  renderer: FieldRenderer,
  componentName: string | undefined,
): Extract<FieldRenderer, { readonly format: string }> | undefined {
  if (componentName === undefined) return undefined;
  const nativeFormat = propertyOf(renderer, "native");
  return isFormatSpec(nativeFormat) ? nativeFormat : undefined;
}

// Doesn't resolve the `string` (cross-feature QN) FieldRenderer variant — the
// list-column path (DataTableCell) doesn't either, so this stays in parity.
export function FieldRendererOutput({
  field,
  renderer,
  row,
  appLocale,
}: {
  readonly field: EditFieldViewModel;
  readonly renderer: FieldRenderer;
  readonly row?: Readonly<Record<string, unknown>>;
  readonly appLocale: string;
}): ReactNode {
  const { Text } = usePrimitives();
  const valueTestId = `field-value-${field.field}`;
  const componentName =
    !isFormatSpec(renderer) && typeof renderer === "object" && renderer !== null
      ? extensionSectionName(renderer)
      : undefined;
  const Component = useColumnRenderer(componentName);
  const nativeFormat =
    Component === undefined ? nativeFormatOf(renderer, componentName) : undefined;
  if (nativeFormat !== undefined) {
    return (
      <FieldRendererOutput
        field={field}
        renderer={nativeFormat}
        appLocale={appLocale}
        {...(row !== undefined && { row })}
      />
    );
  }
  if (isFormatSpec(renderer)) {
    return <FormatSpecOutput field={field} renderer={renderer} appLocale={appLocale} />;
  }
  if (componentName !== undefined) {
    if (Component !== undefined) {
      return (
        <Component
          value={field.value}
          row={row ?? { [field.field]: field.value }}
          column={{ field: field.field }}
        />
      );
    }
    rendererWarn(`[kumiko] fieldRenderer "${componentName}" not registered`);
  }
  return <Text testId={valueTestId}>{stringValue(field.value)}</Text>;
}

function FormatSpecOutput({
  field,
  renderer,
  appLocale,
}: {
  readonly field: EditFieldViewModel;
  readonly renderer: Extract<FieldRenderer, { readonly format: string }>;
  readonly appLocale: string;
}): ReactNode {
  const { Text, JsonView } = usePrimitives();
  const t = useTranslation();
  const valueTestId = `field-value-${field.field}`;
  // format:"json" wants the raw value: JsonView stringifies and highlights itself.
  if (renderer.format === "json") {
    return <JsonView value={field.value} indent={renderer.indent} testId={valueTestId} />;
  }
  if (renderer.format === "file" || renderer.format === "image") {
    return <FileFieldValue field={field} renderer={renderer} testId={valueTestId} />;
  }
  // applyFormatSpec collapses an empty value to "" for list cells; a read-only field shows the
  // placeholder instead so its label never stands alone. priority keeps its own emptyLabel.
  if (isEmptyCellValue(field.value) && renderer.format !== "priority") {
    return <Text testId={valueTestId}>{EMPTY_VALUE_PLACEHOLDER}</Text>;
  }
  // App locale as default when the FormatSpec declares none of its own —
  // otherwise locale-sensitive formats (timestamp/date/number/decimal/
  // bigInt/unit) fell back to Intl's runtime default instead of the app
  // language chosen via LocaleProvider. Prefer renderer.locale
  // when set; coalesce undefined (spread override) back to appLocale.
  return (
    <Text testId={valueTestId}>
      {applyFormatSpec(
        {
          ...renderer,
          locale: stringPropertyOf(renderer, "locale") ?? appLocale,
        },
        field.value,
        t,
      )}
    </Text>
  );
}

function FileFieldValue({
  field,
  renderer,
  testId,
}: {
  readonly field: EditFieldViewModel;
  readonly renderer: Extract<FieldRenderer, { readonly format: "file" | "image" }>;
  readonly testId: string;
}): ReactNode {
  const { Text, FileValueList } = usePrimitives();
  const fileIds = fileIdsOf(field.value);
  if (fileIds.length === 0) return <Text testId={testId}>{EMPTY_VALUE_PLACEHOLDER}</Text>;
  return (
    <FileValueList
      fileIds={fileIds}
      previewOpenByDefault={renderer.format === "file" && renderer.previewOpenByDefault === true}
      {...(renderer.format === "image" && { asImages: true, imageVariant: renderer.variant })}
      {...downloadButtonProps(field)}
      testId={testId}
    />
  );
}

// With field actions beside it, the download link becomes an outlined button to match them.
function downloadButtonProps(field: EditFieldViewModel): {
  readonly downloadAsButton?: true;
  readonly boxed?: true;
} {
  return field.actions !== undefined && field.actions.length > 0
    ? { downloadAsButton: true, boxed: true }
    : {};
}

function stringPropertyOf(value: unknown, key: string): string | undefined {
  const property = propertyOf(value, key);
  return typeof property === "string" ? property : undefined;
}

// Read-only text for a `field.readOnly` field without its own `renderer` —
// per-type formatting that reuses the same value-shaping helpers as the
// editable widgets above, so a text value and its would-be Input widget stay
// derived from the identical parse. `type: "reference"` isn't
// covered here — it needs a live label lookup, see ReadOnlyReferenceValue.
// `isComplexFieldType` types aren't covered either — callers keep those on
// `renderInput`'s existing Banner fallback.
export function readOnlyDisplayText(
  field: EditFieldViewModel,
  appLocale: string,
  t: ReturnType<typeof useTranslation>,
): string {
  const { type, value } = field;
  if (isEmptyCellValue(value)) return EMPTY_VALUE_PLACEHOLDER;
  if (type === "text" && field.writeOnly === true) return t("kumiko.field.writeOnly.set");
  if (type === "text" && field.format === "password") return "••••••••";
  // A projection detail types every field "text", so the boolean value itself decides.
  // The bare boolean format draws a tick or nothing, which would leave "false" blank.
  if (typeof value === "boolean") return t(value ? "kumiko.boolean.yes" : "kumiko.boolean.no");
  const toText = DISPLAY_TEXT_BY_TYPE.get(type) ?? defaultDisplayText;
  return toText(field, value, appLocale);
}
