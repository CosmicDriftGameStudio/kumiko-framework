import type {
  ConfigEditPreview as Preview,
  ConfigEditPreviewLine as PreviewLine,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { usePrimitives } from "../primitives.tsx";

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

// Text renders inline in some hosts, so every row sits in its own block container.
function RowList({
  rows,
  small = false,
}: {
  readonly rows: readonly PreviewRow[];
  readonly small?: boolean;
}): ReactNode {
  const { Text, Heading, FillContainer } = usePrimitives();
  return rows.map((row) => (
    <FillContainer key={row.key}>
      {row.strong ? (
        <Heading variant="group">{row.text}</Heading>
      ) : (
        <Text {...(small && { variant: "small" as const })}>{row.text}</Text>
      )}
    </FillContainer>
  ));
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
  const { Card, Text, FillContainer } = usePrimitives();
  const head = previewRows(preview.head, values, labelOf);
  const foot = previewRows(preview.foot ?? [], values, labelOf);
  const isEmpty = head.length === 0 && foot.length === 0;
  return (
    <Card slots={{ title: translate(preview.title) }} testId="config-edit-preview">
      {isEmpty ? (
        <Text variant="muted" testId="config-edit-preview-empty">
          {translate(preview.emptyHint)}
        </Text>
      ) : (
        <FillContainer className="gap-1">
          <FillContainer>
            <RowList rows={head} />
          </FillContainer>
          {foot.length > 0 && (
            <FillContainer className="mt-4 flex-row flex-wrap gap-x-6 gap-y-1 border-t border-border pt-3 text-muted-foreground">
              <RowList rows={foot} small />
            </FillContainer>
          )}
        </FillContainer>
      )}
    </Card>
  );
}
