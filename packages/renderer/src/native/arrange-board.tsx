import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  type HostInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { type ArrangeApi, useArrange, useArrangeParentId } from "../app/arrange-context.tsx";
import {
  type ArrangePosition,
  type ArrangeRow,
  arrangePositionOf,
  arrangeStep,
  arrangeTargetAt,
  isSameArrangePosition,
} from "../app/arrange-model.ts";
import { useOptionalLocale, useTranslation } from "../i18n.tsx";
import type { DataTableProps } from "../primitives.tsx";
import { type ArrangeListRow, arrangeRowsOf } from "./arrange-step.ts";
import { rowTitleText } from "./data-table-text.ts";
import { useIsWideLayout } from "./layout-helpers.tsx";
import { useSystemControls } from "./system-controls.ts";

const DWELL_OPENS_MS = 600;
// The bar and the large title cover the top of the window, the tab bar its foot.
const SCROLL_ZONE_TOP = 150;
const SCROLL_ZONE_BOTTOM = 130;
const MAX_SCROLL_PER_FRAME = 14;

/** Where the gap for the dragged row opens; "under": as the only sub-row of `rowId`. */
export type ArrangeSlot = {
  readonly rowId: string;
  readonly side: "before" | "after" | "under";
};

export type ArrangeDrag = {
  readonly id: string;
  readonly parentId: string | null;
  readonly label: string;
  readonly height: number;
  /** The row as it is drawn while it floats. */
  readonly content: ReactNode;
  readonly target: ArrangePosition;
  readonly slot: ArrangeSlot | undefined;
  /** Dropped: it stands in the gap until the lists show the stored order. */
  readonly landed: boolean;
  /** Room above the list for what folded over the dragged row, so nothing moves away under the finger. */
  readonly spacer: number;
};

type ActiveDrag = {
  drag: ArrangeDrag | undefined;
  readonly id: string;
  readonly from: ArrangePosition;
  readonly move: ArrangeApi["move"];
  startTop: number;
  translation: number;
  /** Set while the rows above fold: the parent row and where it stood. */
  pinned: { readonly id: string; readonly top: number } | undefined;
};

type DraggedRow = {
  readonly id: string;
  readonly parentId: string | null;
  readonly label: string;
  readonly content: ReactNode;
};

type ArrangeBoardApi = {
  readonly addRow: (
    id: string,
    parentId: string | null,
    view: RefObject<HostInstance | null>,
  ) => () => void;
  readonly setList: (parentId: string | null, rows: readonly ArrangeListRow[]) => () => void;
  readonly titleOf: (id: string | null) => string | undefined;
  readonly start: (row: DraggedRow, move: ArrangeApi["move"]) => void;
  readonly drag: (id: string, translation: number) => void;
  readonly end: (id: string, cancelled: boolean) => void;
  readonly step: (
    row: Omit<DraggedRow, "content">,
    direction: "up" | "down",
    move: ArrangeApi["move"],
  ) => void;
};

const BoardContext = createContext<ArrangeBoardApi | undefined>(undefined);
const DragContext = createContext<ArrangeDrag | undefined>(undefined);
const RowsToSortContext = createContext(false);

export function useHasRowsToSort(): boolean {
  return useContext(RowsToSortContext);
}

export function useArrangeBoard(): ArrangeBoardApi | undefined {
  return useContext(BoardContext);
}

export function useArrangeDrag(): ArrangeDrag | undefined {
  return useContext(DragContext);
}

type ArrangeScroll = {
  readonly track: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Where the content may start: zero, or above it where a large title makes the first offset negative. */
  readonly markTop: () => void;
  readonly by: (delta: number) => void;
};

export function useArrangeScroll(scrollTo: (y: number) => void): ArrangeScroll {
  const latest = useRef(scrollTo);
  latest.current = scrollTo;
  const offset = useRef(0);
  const top = useRef(0);
  return useMemo(
    () => ({
      track: (event) => {
        offset.current = event.nativeEvent.contentOffset.y;
      },
      markTop: () => {
        top.current = Math.min(0, offset.current);
      },
      by: (delta) => {
        const next = Math.max(top.current, offset.current + delta);
        if (next !== offset.current) latest.current(next);
      },
    }),
    [],
  );
}

function slotOf(
  rows: readonly ArrangeRow[],
  movedId: string,
  { parentId, beforeId }: ArrangePosition,
): ArrangeSlot | undefined {
  if (beforeId !== null) return { rowId: beforeId, side: "before" };
  const [last] = rows
    .filter((row) => row.parentId === parentId && row.id !== movedId)
    .sort((a, b) => b.top - a.top);
  if (last !== undefined) return { rowId: last.id, side: "after" };
  return parentId === null ? undefined : { rowId: parentId, side: "under" };
}

function scrollSpeedOf(rowTop: number, rowBottom: number, windowHeight: number): number {
  const above = SCROLL_ZONE_TOP - rowTop;
  if (above > 0) return -MAX_SCROLL_PER_FRAME * Math.min(1, above / SCROLL_ZONE_TOP);
  const below = rowBottom - (windowHeight - SCROLL_ZONE_BOTTOM);
  return below > 0 ? MAX_SCROLL_PER_FRAME * Math.min(1, below / SCROLL_ZONE_BOTTOM) : 0;
}

type ArrangeBoardProps = {
  readonly scroll: ArrangeScroll;
  /** Absent where the rows have no opened content, e.g. on the page of a single row. */
  readonly expandedRowIds?: ReadonlySet<string> | undefined;
  readonly onExpandedRowsChange?: ((rowIds: ReadonlySet<string>) => void) | undefined;
  readonly fill?: boolean;
  /** The copy of the dragged row, drawn above everything. */
  readonly float: ReactNode;
  readonly children: ReactNode;
};

const boardStyles = StyleSheet.create({
  // Above what follows on the page: the floating row may reach over it.
  board: { zIndex: 1 },
  float: { position: "absolute", left: 0, right: 0, top: 0 },
});

/** Knows every arrangeable row below it, also those of separately loaded sub-lists, and runs the one drag at a time. */
export function ArrangeBoard(props: ArrangeBoardProps): ReactNode {
  const wide = useIsWideLayout();
  const windowHeight = useWindowDimensions().height;
  const { haptic } = useSystemControls();
  const latest = useRef({ ...props, wide, windowHeight, haptic });
  latest.current = { ...props, wide, windowHeight, haptic };

  const boardRef = useRef<HostInstance | null>(null);
  const views = useRef(
    new Map<string, { parentId: string | null; view: RefObject<HostInstance | null> }>(),
  );
  const rects = useRef(new Map<string, ArrangeRow>());
  const lists = useRef(new Map<string | null, readonly ArrangeListRow[]>());
  const active = useRef<ActiveDrag | undefined>(undefined);
  const frame = useRef<number | undefined>(undefined);
  const boardTop = useRef(0);
  const [floatTop] = useState(() => new Animated.Value(0));
  const [drag, setDrag] = useState<ArrangeDrag>();
  const [hasRowsToSort, setHasRowsToSort] = useState(false);

  const show = useCallback((next: ArrangeDrag | undefined): void => {
    if (active.current !== undefined) active.current.drag = next;
    setDrag(next);
  }, []);

  const measure = useCallback((): void => {
    boardRef.current?.measureInWindow((_x, top) => {
      boardTop.current = top;
    });
    for (const [id, { parentId, view }] of views.current) {
      view.current?.measureInWindow((_x, top, _width, height) => {
        if (views.current.has(id)) rects.current.set(id, { id, parentId, top, height });
      });
    }
  }, []);

  const titleOf = useCallback(
    (id: string | null) => lists.current.get(null)?.find((row) => row.id === id)?.title,
    [],
  );

  const expand = useCallback((rowId: string, alone: boolean): void => {
    const { expandedRowIds, onExpandedRowsChange } = latest.current;
    onExpandedRowsChange?.(new Set([...(alone ? [] : (expandedRowIds ?? [])), rowId]));
  }, []);

  const track = useCallback((): void => {
    const running = active.current;
    const shown = running?.drag;
    if (running === undefined || shown === undefined || shown.landed) return;
    measure();
    const top = running.startTop + running.translation;
    floatTop.setValue(top - boardTop.current);
    if (running.pinned !== undefined) {
      const moved = running.pinned.top - (rects.current.get(running.pinned.id)?.top ?? 0);
      if (Math.abs(moved) < 1) return;
      running.pinned = undefined;
      show({ ...shown, spacer: Math.max(0, moved) });
      return;
    }
    const rows = [...rects.current.values()];
    const target = arrangeTargetAt(rows, running.id, top + shown.height / 2);
    if (target !== undefined && !isSameArrangePosition(target, shown.target)) {
      show({ ...shown, target, slot: slotOf(rows, running.id, target) });
    }
    const others = rows.filter((row) => row.id !== running.id);
    const speed = scrollSpeedOf(top, top + shown.height, latest.current.windowHeight);
    // A row taken hold of near an edge scrolls only once it is dragged towards that edge.
    const isDraggedToEdge = speed * running.translation > 0;
    const reachedStart = Math.min(...others.map((row) => row.top)) >= SCROLL_ZONE_TOP;
    const reachedEnd =
      Math.max(...others.map((row) => row.top + row.height)) <=
      latest.current.windowHeight - SCROLL_ZONE_BOTTOM;
    if (isDraggedToEdge && !(speed < 0 ? reachedStart : reachedEnd))
      latest.current.scroll.by(speed);
  }, [measure, floatTop, show]);

  const stopLoop = useCallback((): void => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  }, []);
  useEffect(() => stopLoop, [stopLoop]);

  /** Ends the drag; the row it ended at stays where it is on the screen while room above it goes. */
  const settle = useCallback(
    (stored: boolean): void => {
      stopLoop();
      const running = active.current;
      const shown = running?.drag;
      active.current = undefined;
      setDrag(undefined);
      if (running === undefined || shown === undefined || shown.parentId === null) return;
      const joined = stored ? shown.target.parentId : null;
      const keptId = joined ?? shown.parentId;
      const keptTop = rects.current.get(keptId)?.top;
      const keptView = views.current.get(keptId)?.view;
      if (joined !== null && joined !== shown.parentId) expand(joined, !latest.current.wide);
      if (keptTop === undefined || latest.current.wide) return;
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          keptView?.current?.measureInWindow((_x, top) => latest.current.scroll.by(top - keptTop)),
        ),
      );
    },
    [expand, stopLoop],
  );

  const begin = useCallback(
    (row: DraggedRow, height: number): void => {
      const running = active.current;
      if (running === undefined) return;
      const { expandedRowIds, onExpandedRowsChange, haptic: feel } = latest.current;
      feel?.("impact");
      latest.current.scroll.markTop();
      floatTop.setValue(running.startTop - boardTop.current);
      show({
        ...row,
        height,
        target: running.from,
        slot: slotOf([...rects.current.values()], row.id, running.from),
        landed: false,
        spacer: 0,
      });
      const { parentId } = row;
      if (parentId !== null && !latest.current.wide && (expandedRowIds?.size ?? 0) > 1) {
        const order = (lists.current.get(null) ?? []).map((entry) => entry.id);
        const parentTop = rects.current.get(parentId)?.top;
        const foldsAbove = order
          .slice(0, order.indexOf(parentId))
          .some((id) => expandedRowIds?.has(id) === true);
        if (foldsAbove && parentTop !== undefined && onExpandedRowsChange !== undefined)
          running.pinned = { id: parentId, top: parentTop };
        expand(parentId, true);
      }
      const loop = (): void => {
        track();
        frame.current = requestAnimationFrame(loop);
      };
      frame.current = requestAnimationFrame(loop);
    },
    [expand, floatTop, show, track],
  );

  const start = useCallback(
    (row: DraggedRow, move: ArrangeApi["move"]): void => {
      const view = views.current.get(row.id)?.view.current;
      const from = arrangePositionOf(arrangeRowsOf(lists.current), row.id);
      if (active.current !== undefined || view == null || from === undefined) return;
      if (views.current.size < 2) return;
      const running: ActiveDrag = {
        drag: undefined,
        id: row.id,
        from,
        move,
        startTop: 0,
        translation: 0,
        pinned: undefined,
      };
      active.current = running;
      measure();
      view.measureInWindow((_x, top, _width, height) => {
        if (active.current !== running) return;
        running.startTop = top;
        begin(row, height);
      });
    },
    [begin, measure],
  );

  /** At the end of what is mounted the list may go on: the next row of the data is the one to stand before. */
  const storedPositionOf = useCallback((shown: ArrangeDrag): ArrangePosition => {
    const { target, slot } = shown;
    if (target.beforeId !== null || slot?.side !== "after") return target;
    const siblings = (lists.current.get(target.parentId) ?? []).filter(
      (row) => row.id !== shown.id,
    );
    const last = siblings.findIndex((row) => row.id === slot.rowId);
    return { ...target, beforeId: last < 0 ? null : (siblings[last + 1]?.id ?? null) };
  }, []);

  const store = useCallback(
    async (
      { id, parentId, label }: Omit<DraggedRow, "content">,
      from: ArrangePosition,
      to: ArrangePosition,
      move: ArrangeApi["move"],
    ): Promise<void> => {
      const parentLabel = to.parentId === parentId ? undefined : titleOf(to.parentId);
      let stored = false;
      try {
        stored = await move({
          id,
          label,
          from,
          to,
          ...(parentLabel !== undefined && { parentLabel }),
        });
      } finally {
        settle(stored);
      }
    },
    [settle, titleOf],
  );

  const end = useCallback(
    (id: string, cancelled: boolean): void => {
      const running = active.current;
      if (running === undefined || running.id !== id || running.drag?.landed === true) return;
      stopLoop();
      const shown = running.drag;
      const to = shown === undefined ? undefined : storedPositionOf(shown);
      if (
        cancelled ||
        shown === undefined ||
        to === undefined ||
        isSameArrangePosition(running.from, to)
      ) {
        settle(false);
        return;
      }
      show({ ...shown, landed: true });
      void store(shown, running.from, to, running.move);
    },
    [settle, show, stopLoop, store, storedPositionOf],
  );

  const step = useCallback<ArrangeBoardApi["step"]>(
    (row, direction, move) => {
      if (active.current !== undefined) return;
      const rows = arrangeRowsOf(lists.current);
      const from = arrangePositionOf(rows, row.id);
      const to = arrangeStep(rows, row.id, direction);
      if (from === undefined || to === undefined || isSameArrangePosition(from, to)) return;
      active.current = {
        drag: undefined,
        id: row.id,
        from,
        move,
        startTop: 0,
        translation: 0,
        pinned: undefined,
      };
      void store(row, from, to, move);
    },
    [store],
  );

  const board = useMemo(
    (): ArrangeBoardApi => ({
      addRow: (id, parentId, view) => {
        const entry = { parentId, view };
        views.current.set(id, entry);
        return () => {
          // A row that moved to another list may already stand there under the same id.
          if (views.current.get(id) !== entry) return;
          views.current.delete(id);
          rects.current.delete(id);
          // Its handle went with it, so no gesture will end this drag.
          if (active.current?.id === id && active.current.drag?.landed === false) settle(false);
        };
      },
      setList: (parentId, rows) => {
        const countRows = (): void => setHasRowsToSort(arrangeRowsOf(lists.current).length > 1);
        lists.current.set(parentId, rows);
        countRows();
        return () => {
          if (lists.current.get(parentId) !== rows) return;
          lists.current.delete(parentId);
          countRows();
        };
      },
      titleOf,
      start,
      drag: (id, translation) => {
        if (active.current?.id !== id) return;
        active.current.translation = translation;
        track();
      },
      end,
      step,
    }),
    [titleOf, start, track, end, step, settle],
  );

  const hoveredId =
    drag !== undefined && !drag.landed && drag.parentId !== null ? drag.target.parentId : null;
  const opensId =
    hoveredId !== null && props.expandedRowIds?.has(hoveredId) === false ? hoveredId : undefined;
  useEffect(() => {
    if (opensId === undefined) return;
    const handle = setTimeout(() => expand(opensId, false), DWELL_OPENS_MS);
    return () => clearTimeout(handle);
  }, [opensId, expand]);

  const float =
    drag === undefined || drag.landed ? null : (
      <Animated.View
        pointerEvents="none"
        testID="arrange-float"
        style={[boardStyles.float, { transform: [{ translateY: floatTop }] }]}
      >
        {props.float}
      </Animated.View>
    );
  return (
    <BoardContext value={board}>
      <DragContext value={drag}>
        <RowsToSortContext value={hasRowsToSort}>
          {props.fill === true ? (
            // Beside the list, not around it: iOS collapses the large title only over a list that is the screen's first view.
            <>
              {props.children}
              <View
                ref={boardRef}
                collapsable={false}
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
              >
                {float}
              </View>
            </>
          ) : (
            <View ref={boardRef} collapsable={false} style={boardStyles.board}>
              {props.children}
              {float}
            </View>
          )}
        </RowsToSortContext>
      </DragContext>
    </BoardContext>
  );
}

/** Tells the board the order of a list; drawn next to its rows. */
export function ArrangeOrder({
  columns,
  rows,
}: Pick<DataTableProps, "columns" | "rows">): ReactNode {
  const board = useArrangeBoard();
  const parentId = useArrangeParentId();
  const locale = useOptionalLocale();
  const t = useTranslation();
  useEffect(
    () =>
      board?.setList(
        parentId,
        rows.map((row) => ({ id: row.id, title: rowTitleText(columns, row, locale, t) })),
      ),
    [board, parentId, columns, rows, locale, t],
  );
  return null;
}

/** The ref of a row's own line; the board measures it. */
export function useArrangeRowRef(rowId: string): RefObject<HostInstance | null> {
  const board = useArrangeBoard();
  const arranged = useArrange() !== undefined;
  const parentId = useArrangeParentId();
  const ref = useRef<HostInstance | null>(null);
  useEffect(
    () => (arranged ? board?.addRow(rowId, parentId, ref) : undefined),
    [arranged, board, rowId, parentId],
  );
  return ref;
}
