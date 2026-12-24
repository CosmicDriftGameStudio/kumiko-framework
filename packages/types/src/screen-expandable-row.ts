import type { EditRelatedListSection } from "./screen-entity-edit.ts";
import type { ListTableGrouping } from "./screen-list-table.ts";

/** Server-side grouping of an expandable row's sub-list: a fixed `field`, no "Group by" choice. */
export type ExpandableRowGrouping = Omit<ListTableGrouping, "field" | "userChoice" | "fields"> & {
  readonly field: string;
};

/** Rows and their sub-rows carry a drag handle: rows change their order, sub-rows also their parent row.
 *  Needs rows sorted by the stored order; the handles show once every row is loaded, so set a
 *  `pageSize` the list rarely exceeds. */
export type EntityListArrange = {
  /** Write handler with the payload `{ id, parentId, beforeId }`: put record `id` under `parentId`
   *  (null = top level) right before sibling `beforeId` (null = at the end). The client undoes a move
   *  by sending the former position to the same handler. All three come from the client: the handler
   *  checks that `parentId` may hold the record and that `beforeId` is still a sibling there. */
  readonly handler: string;
  /** One sentence above the list that says what dragging does (i18n key). */
  readonly hint?: string;
};

/** Expandable area of an `entityList` row: a relatedList of the row's record.
 *  `id` (tab id) and `countField` (tab badge) have no meaning outside a tabs
 *  layout and are therefore omitted. `kind` stays the discriminator so further
 *  expansion kinds can be added without a breaking change. `table` takes only
 *  `grouping`; the other table options belong on the entityList itself. */
export type EntityListExpandableRow = Omit<
  EditRelatedListSection,
  "id" | "countField" | "count" | "table" | "bulkActions" | "pageHelp"
> & {
  readonly table?: { readonly grouping?: ExpandableRowGrouping };
  readonly arrange?: EntityListArrange;
};
