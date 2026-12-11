import type { ReactNode } from "react";
import { RelatedListSection } from "../components/related-list-section.tsx";
import type { EditSectionViewModel } from "../headless/index.ts";
import { EmbeddedRowsContext } from "./embedded-rows-context.ts";
import type { NativeDetailModel } from "./projection-detail-model.tsx";

type RelatedListModel = Extract<EditSectionViewModel, { readonly kind: "relatedList" }>;

/** A short read-only list without its own header stands on the page itself instead of behind a row. */
export function isInlineList(section: RelatedListModel): boolean {
  return section.readOnly === true && section.showHeader === false;
}

/** The rows are drawn in the page's own flow (the form's list look), not in a second scrolling list. */
export function DetailInlineList({
  section,
  model,
  record,
}: {
  readonly section: RelatedListModel;
  readonly model: NativeDetailModel;
  readonly record: Readonly<Record<string, unknown>>;
}): ReactNode {
  const recordId = record["id"];
  const parentId = model.entityId ?? (typeof recordId === "string" ? recordId : undefined);
  if (parentId === undefined) return null;
  return (
    <EmbeddedRowsContext value>
      <RelatedListSection
        section={section}
        parentId={parentId}
        record={record}
        featureName={model.featureName}
        translate={model.translate}
        labelTitle
        onAfterWrite={model.reload}
        refreshToken={model.reloadNonce}
        onOpenDrawer={model.openDrawer}
      />
    </EmbeddedRowsContext>
  );
}
