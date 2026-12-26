import type { ReactNode } from "react";
import { useAppFeatures } from "../app/app-features-context.tsx";
import { hasDetailScreen } from "../app/nav.tsx";
import { RelatedListSection } from "../components/related-list-section.tsx";
import type { EditSectionViewModel } from "../headless/index.ts";
import { BareSection } from "./detail-section-card.tsx";
import { EmbeddedRowsContext } from "./embedded-rows-context.ts";
import type { NativeDetailModel } from "./projection-detail-model.tsx";
import { GroupTitle } from "./projection-detail-parts.tsx";
import { RowsOpenOwnPageContext } from "./row-detail-store.ts";

type RelatedListModel = Extract<EditSectionViewModel, { readonly kind: "relatedList" }>;

// ponytail: rows are counted by the parent's count; a longer list keeps the row that opens all of it.
const INLINE_ROWS = 10;

/**
 * A short list to be read stands on the page itself instead of behind a row: read-only ones, and ones
 * without their own header whose rows may act but which offer no way to add one.
 */
export function isInlineList(section: RelatedListModel, count: number | undefined): boolean {
  if (count !== undefined && count > INLINE_ROWS) return false;
  if (section.readOnly === true) return true;
  return (
    section.showHeader === false &&
    (section.toolbarActions?.length ?? 0) === 0 &&
    (section.actions?.length ?? 0) === 0 &&
    section.emptyState?.action === undefined
  );
}

/** A row whose record has a detail screen opens that one, not the page drawn from its few columns. */
export function RelatedRowsPage({
  section,
  children,
}: {
  readonly section: RelatedListModel;
  readonly children: ReactNode;
}): ReactNode {
  const features = useAppFeatures();
  const entity = section.rowClick?.entity;
  return (
    <RowsOpenOwnPageContext value={entity !== undefined && hasDetailScreen(features, entity)}>
      {children}
    </RowsOpenOwnPageContext>
  );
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
    <>
      <GroupTitle title={section.title} />
      <BareSection>
        <EmbeddedRowsContext value>
          <RelatedRowsPage section={section}>
            <RelatedListSection
              section={section}
              parentId={parentId}
              record={record}
              featureName={model.featureName}
              translate={model.translate}
              omitTitle
              onAfterWrite={model.reload}
              refreshToken={model.reloadNonce}
              onOpenDrawer={model.openDrawer}
            />
          </RelatedRowsPage>
        </EmbeddedRowsContext>
      </BareSection>
    </>
  );
}
