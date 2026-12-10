import { createContext, isValidElement, type ReactNode, useCallback, useState } from "react";
import { View } from "react-native";
import { flattenChildren } from "./layout-helpers.tsx";

/** What a one-line field tells its grid so neighbours can share one card. */
export type GroupEntry = {
  readonly id: string;
  readonly testId: string | undefined;
  readonly cellIndex: number;
  readonly errors: readonly string[];
  readonly hint: string | undefined;
};

export type GroupPosition = "alone" | "first" | "middle" | "last";

export type FieldGroupCell = {
  readonly cellIndex: number;
  readonly position: GroupPosition;
  /** The whole run this cell belongs to, in field order; its last member draws the notes under it. */
  readonly run: readonly GroupEntry[];
  /** Every row of the grid has its own hint: the card holds them as subtitles of their rows, none stands under it. */
  readonly hintsInRows: boolean;
  readonly report: (entry: GroupEntry) => void;
  readonly forget: (id: string) => void;
};

/** Set around each cell of a single-column grid; absent elsewhere, where every field keeps its own card. */
export const FieldGroupCellContext = createContext<FieldGroupCell | undefined>(undefined);

function isSameEntry(a: GroupEntry | undefined, b: GroupEntry): boolean {
  return (
    a !== undefined &&
    a.testId === b.testId &&
    a.cellIndex === b.cellIndex &&
    a.hint === b.hint &&
    a.errors.length === b.errors.length &&
    a.errors.every((text, index) => text === b.errors[index])
  );
}

function positionOf(hasBefore: boolean, hasAfter: boolean): GroupPosition {
  if (hasBefore && hasAfter) return "middle";
  if (hasAfter) return "first";
  return hasBefore ? "last" : "alone";
}

/** Stacks the cells like a plain column; one-line fields in neighbouring cells pull together into one card, up to the first one with a hint. */
export function FieldGroupStack({
  children,
  gap,
}: {
  readonly children: ReactNode;
  readonly gap: number;
}): ReactNode {
  const [entries, setEntries] = useState<Readonly<Record<string, GroupEntry>>>({});
  const report = useCallback((entry: GroupEntry): void => {
    setEntries((prev) =>
      isSameEntry(prev[entry.id], entry) ? prev : { ...prev, [entry.id]: entry },
    );
  }, []);
  const forget = useCallback((id: string): void => {
    setEntries((prev) =>
      id in prev ? Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)) : prev,
    );
  }, []);
  const byCell = new Map(Object.values(entries).map((entry) => [entry.cellIndex, entry]));
  const entryList = Object.values(entries);
  const everyRowHinted =
    entryList.length > 1 && entryList.every((entry) => entry.hint !== undefined);
  // A lone hint belongs to its own row, so that row ends the card: the note under a card never mixes two
  // rows. When every row has one, they all sit in their rows and the card stays whole.
  const joinsNext = (index: number): boolean =>
    byCell.has(index + 1) &&
    byCell.has(index) &&
    (everyRowHinted || byCell.get(index)?.hint === undefined);
  const runAround = (index: number): readonly GroupEntry[] => {
    let start = index;
    while (joinsNext(start - 1)) start -= 1;
    const run: GroupEntry[] = [];
    for (let at = start; ; at += 1) {
      const entry = byCell.get(at);
      if (entry !== undefined) run.push(entry);
      if (!joinsNext(at)) break;
    }
    return run;
  };
  return (
    <View style={{ gap }}>
      {flattenChildren(children).map((child, index) => {
        const isMember = byCell.has(index);
        const position = isMember ? positionOf(joinsNext(index - 1), joinsNext(index)) : "alone";
        const cell: FieldGroupCell = {
          cellIndex: index,
          position,
          run: position === "alone" ? [] : runAround(index),
          hintsInRows: everyRowHinted && position !== "alone",
          report,
          forget,
        };
        const pullsUp = position === "middle" || position === "last";
        return (
          <View
            key={isValidElement(child) && child.key !== null ? child.key : index}
            style={pullsUp ? { marginTop: -gap } : undefined}
          >
            <FieldGroupCellContext value={cell}>{child}</FieldGroupCellContext>
          </View>
        );
      })}
    </View>
  );
}
