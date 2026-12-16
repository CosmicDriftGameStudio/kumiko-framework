// EntityTags — read-only colored tag row for ANY entity. Drop it on a card or
// detail view: <EntityTags entityName="note" entityId={id} />. Loads the
// catalog (for name+color) and the entity's assignments, renders a TagChip per
// assigned tag. Renders nothing when the entity has no tags.

import { useQuery } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { TAG_CATALOG_QUERY, TagsQueries } from "./constants.ts";
import { TagChip } from "./tag-chip.tsx";

type TagRow = { readonly id: string; readonly name: string; readonly color?: string | null };
type AssignmentRow = {
  readonly tagId: string;
  readonly entityType: string;
  readonly entityId: string;
};

export function EntityTags({
  entityName,
  entityId,
}: {
  readonly entityName: string;
  readonly entityId: string | null;
}): ReactNode {
  const enabled = entityId !== null;
  const catalog = useQuery<{ rows: readonly TagRow[] }>(TagsQueries.tagList, TAG_CATALOG_QUERY, {
    enabled,
    live: true,
    batch: true,
  });
  // entityType server-side, not just entityId: it collapses the parent-ref
  // read gate to this one host entity instead of every registered one.
  const assignments = useQuery<{ rows: readonly AssignmentRow[] }>(
    TagsQueries.assignmentList,
    {
      filters: [
        { field: "entityType", op: "eq", value: entityName },
        { field: "entityId", op: "eq", value: entityId },
      ],
    },
    { enabled, live: true, batch: true },
  );

  if (entityId === null) return null;
  const byId = new Map((catalog.data?.rows ?? []).map((t) => [t.id, t]));
  const assigned = assignments.data?.rows ?? [];
  if (assigned.length === 0) return null;

  return (
    <div data-testid="entity-tags" className="flex flex-wrap gap-1">
      {assigned.map((a) => {
        const tag = byId.get(a.tagId);
        return <TagChip key={a.tagId} name={tag?.name ?? a.tagId} color={tag?.color} />;
      })}
    </div>
  );
}
