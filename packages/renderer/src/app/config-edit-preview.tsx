import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { usePrimitives } from "../primitives.tsx";

type Preview = NonNullable<ConfigEditScreenDefinition["preview"]>;
type PreviewLine = Preview["head"][number];

export type PreviewRow = {
  readonly key: string;
  readonly text: string;
  readonly strong: boolean;
};

const DEFAULT_SEPARATOR = " · ";

function presentValue(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim() === "" ? undefined : value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

// A value with line breaks (an address) becomes one row per line.
function rowsOfLine(
  line: PreviewLine,
  values: Readonly<Record<string, unknown>>,
  labelOf: (fieldName: string) => string,
): readonly PreviewRow[] {
  const parts = line.fields.flatMap((fieldName) => {
    const value = presentValue(values[fieldName]);
    if (value === undefined) return [];
    return [line.labeled === true ? `${labelOf(fieldName)} ${value}` : value];
  });
  if (parts.length === 0) return [];
  const lineKey = line.fields.join("+");
  return parts
    .join(line.separator ?? DEFAULT_SEPARATOR)
    .split("\n")
    .map((text, rowNumber) => ({
      key: `${lineKey}#${rowNumber}`,
      text,
      strong: line.emphasis === "strong",
    }));
}

export function previewRows(
  lines: readonly PreviewLine[],
  values: Readonly<Record<string, unknown>>,
  labelOf: (fieldName: string) => string,
): readonly PreviewRow[] {
  return lines.flatMap((line) => rowsOfLine(line, values, labelOf));
}

function RowList({ rows }: { readonly rows: readonly PreviewRow[] }): ReactNode {
  const { Text, Heading } = usePrimitives();
  return rows.map((row) =>
    row.strong ? (
      <Heading key={row.key} variant="group">
        {row.text}
      </Heading>
    ) : (
      <Text key={row.key}>{row.text}</Text>
    ),
  );
}

export function ConfigEditPreviewCard({
  preview,
  values,
  translate,
  labelOf,
}: {
  readonly preview: Preview;
  readonly values: Readonly<Record<string, unknown>>;
  readonly translate: (key: string) => string;
  readonly labelOf: (fieldName: string) => string;
}): ReactNode {
  const { Card, Text } = usePrimitives();
  const head = previewRows(preview.head, values, labelOf);
  const foot = previewRows(preview.foot ?? [], values, labelOf);
  const isEmpty = head.length === 0 && foot.length === 0;
  return (
    <Card
      slots={{
        title: translate(preview.title),
        ...(foot.length > 0 && { footer: <RowList rows={foot} /> }),
      }}
      testId="config-edit-preview"
    >
      {isEmpty ? (
        <Text variant="muted" testId="config-edit-preview-empty">
          {translate(preview.emptyHint)}
        </Text>
      ) : (
        <RowList rows={head} />
      )}
    </Card>
  );
}
