import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  type ContentCollectionDefinition,
  defineQueryHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import type { TemplateEditPolicy } from "../template-edit-policy.ts";
import { DEFAULT_COLLECTION_ACCESS } from "../web/constants.ts";
import {
  type CollectionEntryRow,
  collectionStore,
  readableCollectionEntry,
} from "./collection-shared.ts";
import { isCodeManagedTextBlock } from "./template-gates.ts";

// Single entry of one collection, for the editor behind a tree node. Same
// per-collection construction as collection-list — see there for why.
export function makeCollectionItemQuery(
  collection: ContentCollectionDefinition,
  editPolicy: TemplateEditPolicy,
) {
  const store = collectionStore(collection);
  return defineQueryHandler({
    name: `${collection.id}-item`,
    schema: z.object({
      slug: z.string().min(1).max(80),
      locale: z.string().min(2).max(8),
      /** Narrows the read to the SYSTEM reference rows — SystemAdmin only. */
      tenantIdOverride: z.literal(SYSTEM_TENANT_ID).optional(),
    }),
    access: collection.access ?? DEFAULT_COLLECTION_ACCESS,
    description:
      collection.ownership === "user"
        ? `Reads one of the caller's own "${collection.id}" entries by slug and locale, returning null when that user has none; use it to open a single entry in the editor rather than to list the collection.`
        : `Reads one tenant-wide "${collection.id}" entry by slug and locale, returning null when it does not exist; use it to open a single entry in the editor rather than to list the collection.`,
    handler: async (query, ctx) => {
      const override = query.payload.tenantIdOverride;
      const tenantId = override ?? query.user.tenantId;
      const row = await fetchOne<CollectionEntryRow>(ctx.db, store.table, {
        tenantId,
        slug: query.payload.slug,
        kind: collection.kind,
        locale: query.payload.locale,
        ...store.scopeOf(query.user),
      });

      if (!row) return null;
      return {
        ...(await readableCollectionEntry(row, store, `${collection.id}-item`)),
        codeManaged: isCodeManagedTextBlock(editPolicy, {
          tenantId,
          kind: collection.kind,
          slug: row.slug,
          ownership: collection.ownership,
        }),
      };
    },
  });
}
