import type { ReactNode } from "react";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";

type TextBlockFields = {
  readonly titleField?: string;
  readonly metaField?: string;
  readonly valueField: string;
};

function textOf(row: Readonly<Record<string, unknown>>, field: string | undefined): string {
  const value = field === undefined ? undefined : row[field];
  if (typeof value === "string") return value;
  return typeof value === "number" ? String(value) : "";
}

// One box per row: title and muted meta line on top, the text in a bordered box, a copy button
// for exactly that text.
export function RelatedTextBlocks({
  rows,
  fields,
  testId,
}: {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly fields: TextBlockFields;
  readonly testId?: string;
}): ReactNode {
  const t = useTranslation();
  const { FillContainer, Text, CopyButton } = usePrimitives();
  return (
    <FillContainer {...(testId !== undefined && { testId })} className="gap-4 p-4">
      {rows.map((row, index) => {
        const id = String(row["id"] ?? index);
        const title = textOf(row, fields.titleField);
        const meta = textOf(row, fields.metaField);
        const value = textOf(row, fields.valueField);
        return (
          <FillContainer
            key={id}
            {...(testId !== undefined && { testId: `${testId}-block-${id}` })}
            className="gap-2"
          >
            <FillContainer className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <FillContainer className="flex-row flex-wrap items-baseline gap-x-2">
                {title !== "" && (
                  <FillContainer className="font-semibold text-foreground">
                    <Text>{title}</Text>
                  </FillContainer>
                )}
                {meta !== "" && <Text variant="muted">{meta}</Text>}
              </FillContainer>
              <CopyButton
                text={value}
                label={t("kumiko.copy.copy")}
                copiedLabel={t("kumiko.copy.copied")}
                variant="secondary"
                {...(testId !== undefined && { testId: `${testId}-copy-${id}` })}
              />
            </FillContainer>
            <FillContainer
              {...(testId !== undefined && { testId: `${testId}-value-${id}` })}
              className="whitespace-pre-wrap break-words rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground"
            >
              {value}
            </FillContainer>
          </FillContainer>
        );
      })}
    </FillContainer>
  );
}
