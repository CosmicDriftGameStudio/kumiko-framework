import type { NavIconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { ErrorNotice } from "../app/error-reference.tsx";
import { formatDayLabel } from "../headless/format/day-label.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import { type DataTableRowAction, usePrimitives } from "../primitives.tsx";
import { serverNowMs } from "../server-clock.ts";
import { BlockActions, textOf } from "./related-text-blocks.tsx";

type HistoryFields = {
  readonly titleField: string;
  readonly valueField: string;
  readonly metaField?: string;
  readonly iconByValue?: Readonly<Record<string, NavIconKey>>;
  readonly textFieldByValue?: Readonly<Record<string, string>>;
};

export function RelatedHistory({
  rows,
  fields,
  optionLabel,
  rowActions,
  onActionError,
}: {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly fields: HistoryFields;
  readonly optionLabel: (value: string) => string;
  readonly rowActions?: readonly DataTableRowAction[] | undefined;
  readonly onActionError: (notice: ErrorNotice | null) => void;
}): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { HistoryList, FillContainer, Text } = usePrimitives();
  const now = serverNowMs();
  const items = rows.map((row, index) => {
    const id = String(row["id"] ?? index);
    const kind = textOf(row, fields.titleField);
    const textField = fields.textFieldByValue?.[kind] ?? fields.valueField;
    const icon = fields.iconByValue?.[kind];
    const date =
      fields.metaField === undefined
        ? undefined
        : formatDayLabel(row[fields.metaField], now, locale);
    return {
      id,
      title: kind === "" ? "" : optionLabel(kind),
      text: textOf(row, textField),
      ...(icon !== undefined && { icon }),
      ...(date !== undefined && { date }),
      ...(rowActions !== undefined &&
        rowActions.length > 0 && {
          actions: (
            <FillContainer className="flex-row flex-wrap items-center gap-2">
              <BlockActions
                actions={rowActions}
                vm={{ id, values: row }}
                onActionError={onActionError}
              />
            </FillContainer>
          ),
        }),
    };
  });
  if (HistoryList !== undefined) {
    return (
      <FillContainer className="px-4">
        <HistoryList
          items={items}
          moreLabel={t("kumiko.history.more")}
          lessLabel={t("kumiko.history.less")}
          testId="related-history"
        />
      </FillContainer>
    );
  }
  return (
    <FillContainer testId="related-history" className="gap-4 p-4">
      {items.map((item) => (
        <FillContainer key={item.id} className="gap-1">
          <Text>{item.date === undefined ? item.title : `${item.title} · ${item.date}`}</Text>
          {item.text !== "" && <Text variant="muted">{item.text}</Text>}
          {item.actions}
        </FillContainer>
      ))}
    </FillContainer>
  );
}
