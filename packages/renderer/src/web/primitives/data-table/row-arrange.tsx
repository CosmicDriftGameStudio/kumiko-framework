import { GripVertical } from "lucide-react";
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useArrange, useArrangeParentId } from "../../../app/arrange-context.tsx";
import {
  type ArrangePosition,
  type ArrangeRow,
  arrangePositionOf,
  arrangeTargetAt,
  isSameArrangePosition,
} from "../../../app/arrange-model.ts";
import { useOptionalTranslation } from "../../../index.ts";
import { cn } from "../../lib/cn.ts";
import { usePointerDrag } from "../../widgets/use-pointer-drag.ts";

const EXPAND_HOVER_MS = 600;
const SCROLL_EDGE_PX = 48;
const SCROLL_STEP_PX = 12;

type GripEntry = {
  readonly grip: HTMLElement;
  readonly parentId: string | null;
  readonly label: string;
  /** Set on a folded top-level row only. */
  readonly expand: (() => void) | undefined;
};

type Pointer = { readonly x: number; readonly y: number };

type Drag = {
  readonly id: string;
  readonly from: ArrangePosition;
  readonly to: ArrangePosition;
  readonly line: { readonly rowId: string; readonly edge: "top" | "bottom" } | undefined;
  /** Undefined until the pointer moved. */
  readonly pointer: Pointer | undefined;
};

type ArrangeBoard = {
  readonly drag: Drag | null;
  readonly entries: Map<string, GripEntry>;
  /** Grip that keeps the keyboard focus while its row moves. */
  readonly focusId: { current: string | null };
  /** Set while a move is being stored: the rows do not show its order yet. */
  readonly moving: { current: boolean };
  readonly rows: () => readonly ArrangeRow[];
  readonly start: (id: string) => void;
  readonly moveTo: (pointer: Pointer) => void;
  readonly abort: () => void;
  /** The finished drag, undefined when it was aborted or never moved. */
  readonly finish: () => Drag | undefined;
};

const ArrangeBoardContext = createContext<ArrangeBoard | null>(null);

function rowElementOf(grip: HTMLElement): HTMLElement {
  return grip.closest<HTMLElement>("tr, li") ?? grip;
}

function lineOf(rows: readonly ArrangeRow[], movedId: string, to: ArrangePosition): Drag["line"] {
  if (to.beforeId !== null) return { rowId: to.beforeId, edge: "top" };
  // At the end of the top level the line belongs below the last open group, not below its header.
  const candidates = rows.filter(
    (row) =>
      row.id !== movedId &&
      row.parentId !== movedId &&
      (to.parentId === null || row.parentId === to.parentId),
  );
  const last = candidates.toSorted((a, b) => a.top - b.top).at(-1);
  return last === undefined ? undefined : { rowId: last.id, edge: "bottom" };
}

function scrollParentOf(element: HTMLElement): HTMLElement | undefined {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (/auto|scroll/.test(overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return undefined;
}

/** Scrolls when the pointer rests near the edge of the area the row scrolls in. */
function scrollAtEdge(row: HTMLElement, y: number): boolean {
  const parent = scrollParentOf(row);
  const bounds = parent?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  const target = parent ?? document.scrollingElement;
  if (target === null) return false;
  const direction =
    y < bounds.top + SCROLL_EDGE_PX ? -1 : y > bounds.bottom - SCROLL_EDGE_PX ? 1 : 0;
  if (direction === 0) return false;
  const before = target.scrollTop;
  target.scrollTop += direction * SCROLL_STEP_PX;
  return target.scrollTop !== before;
}

function useArrangeBoard(): ArrangeBoard {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [entries] = useState(() => new Map<string, GripEntry>());
  const focusId = useRef<string | null>(null);
  const moving = useRef(false);
  const active = useRef<{
    id: string;
    from: ArrangePosition;
    pointer: Pointer | undefined;
  } | null>(null);
  const hover = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);

  const rows = (): readonly ArrangeRow[] =>
    Array.from(entries, ([id, entry]) => {
      const rect = rowElementOf(entry.grip).getBoundingClientRect();
      return { id, parentId: entry.parentId, top: rect.top, height: rect.height };
    });

  const clearHover = (): void => {
    if (hover.current !== null) clearTimeout(hover.current.timer);
    hover.current = null;
  };

  // Only a sub-row can be dropped into a folded row, so only its drag opens one.
  const openOnHover = (all: readonly ArrangeRow[], y: number): void => {
    const over = all.find((row) => y >= row.top && y < row.top + row.height);
    const expand =
      over !== undefined && active.current?.from.parentId !== null
        ? entries.get(over.id)?.expand
        : undefined;
    if (over === undefined || expand === undefined) {
      clearHover();
      return;
    }
    if (hover.current?.id === over.id) return;
    clearHover();
    hover.current = { id: over.id, timer: setTimeout(expand, EXPAND_HOVER_MS) };
  };

  const moveTo = (pointer: Pointer): void => {
    const current = active.current;
    if (current === null) return;
    current.pointer = pointer;
    const { y } = pointer;
    const all = rows();
    openOnHover(all, y);
    const to = arrangeTargetAt(all, current.id, y) ?? current.from;
    const line = isSameArrangePosition(current.from, to) ? undefined : lineOf(all, current.id, to);
    setDrag({ id: current.id, from: current.from, to, line, pointer });
  };

  const stop = (): void => {
    active.current = null;
    clearHover();
    setDrag(null);
  };

  const start = (id: string): void => {
    if (moving.current) return;
    const from = arrangePositionOf(rows(), id);
    if (from === undefined) return;
    active.current = { id, from, pointer: undefined };
    setDrag({ id, from, to: from, line: undefined, pointer: undefined });
  };

  const finish = (): Drag | undefined => {
    const current = active.current;
    const to =
      current?.pointer === undefined
        ? undefined
        : arrangeTargetAt(rows(), current.id, current.pointer.y);
    stop();
    if (current === null || to === undefined) return undefined;
    return { id: current.id, from: current.from, to, line: undefined, pointer: undefined };
  };

  // The frame loop and the key listener live as long as one drag, the callbacks read refs only.
  const latest = useRef({ moveTo, stop });
  latest.current = { moveTo, stop };
  const draggedId = drag?.id;
  useEffect(() => {
    if (draggedId === undefined) return;
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.stop();
    };
    let frame = requestAnimationFrame(function tick() {
      const pointer = active.current?.pointer;
      const grip = entries.get(draggedId)?.grip;
      if (
        pointer !== undefined &&
        grip !== undefined &&
        scrollAtEdge(rowElementOf(grip), pointer.y)
      ) {
        latest.current.moveTo(pointer);
      }
      frame = requestAnimationFrame(tick);
    });
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [draggedId, entries]);

  useEffect(() => {
    const releaseFocus = (): void => {
      focusId.current = null;
    };
    window.addEventListener("pointerdown", releaseFocus, true);
    return () => window.removeEventListener("pointerdown", releaseFocus, true);
  }, []);

  return { drag, entries, focusId, moving, rows, start, moveTo, abort: stop, finish };
}

/** One board per tree of tables: the sub-tables of expanded rows join the outer one. */
export function RowArrangeRoot({ children }: { readonly children: ReactNode }): ReactNode {
  const outer = useContext(ArrangeBoardContext);
  const own = useArrangeBoard();
  const arranging = useArrange() !== undefined;
  // Always the same element, so a search or sort that ends arranging does not remount the table.
  return (
    <ArrangeBoardContext.Provider value={outer ?? (arranging ? own : null)}>
      {children}
    </ArrangeBoardContext.Provider>
  );
}

export type RowArrange = {
  /** Null in the outer table, else the row the sub-table belongs to. */
  readonly parentId: string | null;
  readonly hint: string | undefined;
  /** Marks of a running drag on the row element. */
  readonly rowProps: (rowId: string) => {
    readonly "data-arrange-dragged"?: true;
    readonly "data-arrange-target"?: true;
    readonly "data-arrange-line"?: "top" | "bottom";
  };
};

/** Undefined where the list cannot be arranged. */
export function useRowArrange(): RowArrange | undefined {
  const api = useArrange();
  const board = useContext(ArrangeBoardContext);
  const parentId = useArrangeParentId();
  if (api === undefined || board === null) return undefined;
  const { drag } = board;
  return {
    parentId,
    hint: api.hint,
    rowProps: (rowId) => ({
      ...(drag?.id === rowId && { "data-arrange-dragged": true as const }),
      ...(drag !== null &&
        drag.from.parentId !== null &&
        drag.to.parentId === rowId && { "data-arrange-target": true as const }),
      ...(drag?.line?.rowId === rowId && { "data-arrange-line": drag.line.edge }),
    }),
  };
}

export const ARRANGE_ROW_CLASS = cn(
  "data-[arrange-dragged]:bg-card data-[arrange-dragged]:opacity-80 data-[arrange-dragged]:shadow-lg",
  // On the cells of a table row: its sticky actions cell would cover an outline of the row.
  "[li&]:data-[arrange-target]:outline-2 [li&]:data-[arrange-target]:-outline-offset-2 [li&]:data-[arrange-target]:outline-primary",
  "data-[arrange-target]:[&>td]:shadow-[inset_0_2px_0_var(--color-primary),inset_0_-2px_0_var(--color-primary)]",
  "data-[arrange-target]:[&>td:first-child]:shadow-[inset_2px_0_0_var(--color-primary),inset_0_2px_0_var(--color-primary),inset_0_-2px_0_var(--color-primary)]",
  "data-[arrange-target]:[&>td:last-child]:shadow-[inset_-2px_0_0_var(--color-primary),inset_0_2px_0_var(--color-primary),inset_0_-2px_0_var(--color-primary)]",
  "data-[arrange-line=top]:shadow-[inset_0_2px_0_var(--color-primary)] data-[arrange-line=top]:[&>td]:shadow-[inset_0_2px_0_var(--color-primary)]",
  "data-[arrange-line=bottom]:shadow-[inset_0_-2px_0_var(--color-primary)] data-[arrange-line=bottom]:[&>td]:shadow-[inset_0_-2px_0_var(--color-primary)]",
);

function neighbourPosition(
  rows: readonly ArrangeRow[],
  id: string,
  step: -1 | 1,
): ArrangePosition | undefined {
  const parentId = rows.find((row) => row.id === id)?.parentId;
  if (parentId === undefined) return undefined;
  const siblings = rows
    .filter((row) => row.parentId === parentId)
    .toSorted((a, b) => a.top - b.top);
  const index = siblings.findIndex((row) => row.id === id);
  if (siblings[index + step] === undefined) return undefined;
  // Moving down means standing before the sibling after the next one.
  return { parentId, beforeId: siblings[step === -1 ? index - 1 : index + 2]?.id ?? null };
}

export function RowArrangeGrip({
  rowId,
  label,
  expand,
}: {
  readonly rowId: string;
  readonly label: string;
  readonly expand?: () => void;
}): ReactNode {
  const api = useArrange();
  const board = useContext(ArrangeBoardContext);
  const parentId = useArrangeParentId();
  const t = useOptionalTranslation();
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const grip = ref.current;
    if (grip === null || board === null) return;
    board.entries.set(rowId, { grip, parentId, label, expand });
    // A moved row is re-inserted into the DOM, which drops the focus.
    if (board.focusId.current === rowId && document.activeElement === document.body) grip.focus();
    return () => {
      if (board.entries.get(rowId)?.grip === grip) board.entries.delete(rowId);
    };
  });

  const move = (from: ArrangePosition, to: ArrangePosition): void => {
    if (api === undefined || board === null || board.moving.current) return;
    const parentLabel = to.parentId === null ? undefined : board.entries.get(to.parentId)?.label;
    board.moving.current = true;
    void api
      .move({
        id: rowId,
        label,
        from,
        to,
        ...(parentLabel !== undefined && { parentLabel }),
      })
      .finally(() => {
        board.moving.current = false;
      });
  };

  const drag = usePointerDrag({
    onStart: (event) => {
      board?.start(rowId);
      return { x: event.clientX, y: event.clientY };
    },
    onMove: (start, { dx, dy }) => board?.moveTo({ x: start.x + dx, y: start.y + dy }),
    onEnd: () => {
      const done = board?.finish();
      if (done !== undefined) move(done.from, done.to);
    },
  });

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    // The row opens on Enter and navigates on arrows; neither may reach it from the grip.
    event.stopPropagation();
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    if (board === null) return;
    const rows = board.rows();
    const from = arrangePositionOf(rows, rowId);
    const to = neighbourPosition(rows, rowId, event.key === "ArrowUp" ? -1 : 1);
    if (from === undefined || to === undefined) return;
    board.focusId.current = rowId;
    move(from, to);
  };

  const dragged = board?.drag?.id === rowId ? board.drag : undefined;
  const pointer = dragged?.pointer;
  const newParent =
    dragged !== undefined &&
    dragged.to.parentId !== null &&
    dragged.to.parentId !== dragged.from.parentId
      ? board?.entries.get(dragged.to.parentId)?.label
      : undefined;

  return (
    <>
      <button
        ref={ref}
        type="button"
        className="inline-flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing max-md:h-11"
        aria-label={t?.("kumiko.list.arrange.handle", { label }) ?? `Move ${label}`}
        data-testid={`arrange-handle-${rowId}`}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (event.relatedTarget !== null && board !== null) board.focusId.current = null;
        }}
        {...drag}
        onPointerDown={(event) => {
          event.stopPropagation();
          if (event.button !== 0) return;
          drag.onPointerDown(event);
          // preventDefault of the drag also keeps the grip from taking the focus Escape needs.
          event.currentTarget.focus();
        }}
        onPointerCancel={(event) => {
          board?.abort();
          drag.onPointerCancel(event);
        }}
      >
        <GripVertical className="size-4" aria-hidden="true" />
      </button>
      {pointer !== undefined &&
        // The body, so neither the scroll area clips it nor a sticky cell covers it.
        createPortal(
          <span
            className="pointer-events-none fixed z-50 flex flex-col rounded-md border bg-card px-3 py-1.5 text-sm font-medium whitespace-nowrap shadow-lg"
            style={{ left: pointer.x + 16, top: pointer.y + 12 }}
          >
            {label}
            <span role="status" className="text-xs text-primary empty:hidden">
              {newParent !== undefined &&
                (t?.("kumiko.list.arrange.target", { parent: newParent }) ??
                  `moves to ${newParent}`)}
            </span>
          </span>,
          document.body,
        )}
    </>
  );
}
