import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import type { ReactNode } from "react";
import type { ErrorNotice } from "../app/error-reference.tsx";
import type { ListRowViewModel } from "../headless/index.ts";
import { useTranslation } from "../i18n.tsx";
import { type DataTableRowAction, usePrimitives } from "../primitives.tsx";
import { editActionOf } from "./related-photo-grid.tsx";
import { RenderEditActionButton } from "./render-edit-action-button.tsx";

type TextBlockFields = {
  readonly titleField?: string;
  readonly metaField?: string;
  readonly valueField: string;
};

export function textOf(
  row: Readonly<Record<string, unknown>>,
  field: string | undefined,
  t: (key: string) => string,
): string {
  const value = field === undefined ? undefined : row[field];
  if (value === PII_ERASED_SENTINEL) return t("kumiko.pii.erased");
  if (typeof value === "string") return value;
  return typeof value === "number" ? String(value) : "";
}

export function BlockActions({
  actions,
  vm,
  onActionError,
}: {
  readonly actions: readonly DataTableRowAction[];
  readonly vm: ListRowViewModel;
  readonly onActionError: (notice: ErrorNotice | null) => void;
}): ReactNode {
  const { Button, Dialog } = usePrimitives();
  return actions
    .filter((action) => action.isVisible?.(vm) !== false)
    .map((action) => (
      <RenderEditActionButton
        key={action.id}
        action={editActionOf(action, vm)}
        Button={Button}
        Dialog={Dialog}
        onError={onActionError}
      />
    ));
}

// One box per row: title and muted meta line on top, the text in a bordered box, a copy button
// for exactly that text. Row actions replace the built-in copy button, so a section that
// declares its own copy action does not draw two.
export function RelatedTextBlocks({
  rows,
  fields,
  rowActions,
  onActionError,
  testId,
  inset = true,
}: {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly fields: TextBlockFields;
  readonly rowActions?: readonly DataTableRowAction[] | undefined;
  readonly onActionError: (notice: ErrorNotice | null) => void;
  readonly testId?: string;
  /** false inside a card that already pads its body, so blocks line up with the card title. */
  readonly inset?: boolean;
}): ReactNode {
  const t = useTranslation();
  const { FillContainer, Text, CopyButton } = usePrimitives();
  return (
    <FillContainer
      {...(testId !== undefined && { testId })}
      className={inset ? "gap-4 p-4" : "gap-4"}
    >
      {rows.map((row, index) => {
        const id = String(row["id"] ?? index);
        const title = textOf(row, fields.titleField, t);
        const meta = textOf(row, fields.metaField, t);
        const value = textOf(row, fields.valueField, t);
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
              {rowActions !== undefined && rowActions.length > 0 ? (
                <FillContainer className="flex-row items-center gap-2">
                  <BlockActions
                    actions={rowActions}
                    vm={{ id, values: row }}
                    onActionError={onActionError}
                  />
                </FillContainer>
              ) : (
                <CopyButton
                  text={value}
                  label={t("kumiko.copy.copy")}
                  copiedLabel={t("kumiko.copy.copied")}
                  variant="secondary"
                  {...(testId !== undefined && { testId: `${testId}-copy-${id}` })}
                />
              )}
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
