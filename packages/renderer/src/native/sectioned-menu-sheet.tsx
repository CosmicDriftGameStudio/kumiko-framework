import type { ReactNode } from "react";
import { menuGroupsOf } from "./list-controls-model.ts";
import { OptionRow, RowCard, SheetGroup } from "./list-filter-sheet.tsx";
import { NativeSheet } from "./sheet.tsx";
import type { SystemMenuAction } from "./system-controls.ts";

/** A sheet of menu rows: one headed group per section, chosen rows checked. */
export function SectionedMenuSheet({
  title,
  entries,
  onPick,
  onClose,
}: {
  readonly title: string;
  readonly entries: readonly SystemMenuAction[];
  readonly onPick: (id: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <NativeSheet visible title={title} onClose={onClose} testID="list-more-sheet">
      {menuGroupsOf(entries).map((group) => (
        <SheetGroup key={group.entries[0]?.id ?? group.section} title={group.section}>
          <RowCard>
            {group.entries.map((entry) => (
              <OptionRow
                key={entry.id}
                label={entry.title}
                checked={entry.checked === true}
                subtitle={entry.subtitle}
                disabled={entry.disabled === true}
                destructive={entry.destructive === true}
                testId={`list-more-${entry.id}`}
                onPress={() => {
                  onClose();
                  onPick(entry.id);
                }}
              />
            ))}
          </RowCard>
        </SheetGroup>
      ))}
    </NativeSheet>
  );
}
