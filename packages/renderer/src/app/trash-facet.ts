import type { Translate } from "../headless/index.ts";
import type { DataTableFacet } from "../primitives.tsx";

// Not a real field: keeps the trash toggle out of the `.f.<field>` facet namespace.
export const TRASH_FACET_FIELD = "__trash";

const TRASH_CHIP_VALUE = "trash";

/** One toggle chip in the facet row that switches the list to the soft-deleted rows. */
export function buildTrashFacet(translate: Translate): DataTableFacet {
  const label = translate("kumiko.list.trash.toggle");
  return {
    field: TRASH_FACET_FIELD,
    label,
    options: [{ value: TRASH_CHIP_VALUE, label }],
    chips: [{ id: TRASH_CHIP_VALUE, label, values: [TRASH_CHIP_VALUE] }],
  };
}

export function withTrashValue(
  filters: Readonly<Record<string, readonly string[]>>,
  trashActive: boolean,
): Readonly<Record<string, readonly string[]>> {
  return trashActive ? { ...filters, [TRASH_FACET_FIELD]: [TRASH_CHIP_VALUE] } : filters;
}
