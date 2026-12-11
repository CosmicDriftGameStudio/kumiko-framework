// Ids are kebab-case (RowAction.id doc): aggregate-object-verb ("order-ship") or verb-prefix
// ("add-item"). Resolution order: full id, last kebab segment, first kebab segment.
export function lookupByActionId<T>(
  table: Readonly<Partial<Record<string, T>>>,
  id: string,
): T | undefined {
  const lastDash = id.lastIndexOf("-");
  const firstDash = id.indexOf("-");
  return (
    table[id] ??
    (lastDash === -1 ? undefined : table[id.slice(lastDash + 1)]) ??
    (firstDash === -1 ? undefined : table[id.slice(0, firstDash)])
  );
}
