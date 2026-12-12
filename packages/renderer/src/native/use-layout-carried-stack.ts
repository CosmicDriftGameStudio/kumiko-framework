import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from "react";
import type { NavRoute } from "../app/nav.tsx";
import type { createRouteMemoryStore } from "../context/route-memory-context.tsx";
import { routeOf } from "./navigation.tsx";
import {
  detailStackOfNarrow,
  narrowStackOfDetail,
  type StackRoute,
  stackOfRoute,
  topScreenOf,
} from "./navigation-stack.ts";
import type { SplitSelection } from "./split-shell.tsx";

// The key is fixed per pick so the page's route memory is findable before the navigation reports its first change.
export function detailStackOf(selection: SplitSelection): readonly StackRoute[] {
  return selection.stack ?? stackOfRoute(`detail-${selection.serial}`, selection.route);
}

export function useLayoutCarriedStack({
  routeMemory,
  selection,
  splitActive,
  setPicked,
  setTopScreenId,
}: {
  readonly routeMemory: ReturnType<typeof createRouteMemoryStore>;
  readonly selection: SplitSelection | undefined;
  readonly splitActive: boolean;
  readonly setPicked: Dispatch<SetStateAction<SplitSelection | undefined>>;
  readonly setTopScreenId: Dispatch<SetStateAction<string | undefined>>;
}): {
  readonly narrowStack: readonly StackRoute[] | undefined;
  readonly select: (route: NavRoute) => void;
  readonly onStackChange: (stack: readonly StackRoute[]) => void;
} {
  const stackRef = useRef<readonly StackRoute[] | undefined>(undefined);
  const [narrowStack, setNarrowStack] = useState<readonly StackRoute[] | undefined>(undefined);
  const select = useCallback(
    (route: NavRoute) => {
      setTopScreenId(undefined);
      stackRef.current = undefined;
      routeMemory.prune(new Set());
      setPicked((previous) => ({ route, serial: (previous?.serial ?? 0) + 1 }));
    },
    [routeMemory, setPicked, setTopScreenId],
  );
  const [wasSplit, setWasSplit] = useState(splitActive);
  if (wasSplit !== splitActive) {
    // The window changed layout: the other layout continues where this one stood instead of starting over.
    setWasSplit(splitActive);
    if (selection !== undefined && splitActive) {
      const detail =
        stackRef.current === undefined ? undefined : detailStackOfNarrow(stackRef.current);
      const first = detail?.[0];
      stackRef.current = detail;
      setNarrowStack(undefined);
      setTopScreenId(detail === undefined ? undefined : topScreenOf(detail)?.screenId);
      setPicked({
        route: first?.name === "screen" ? routeOf(first.params) : selection.route,
        serial: selection.serial + 1,
        ...(detail !== undefined && { stack: detail }),
      });
    } else {
      const detail = stackRef.current ?? (selection === undefined ? [] : detailStackOf(selection));
      const carried = narrowStackOfDetail(detail);
      stackRef.current = carried;
      setNarrowStack(carried);
    }
  }
  const onStackChange = useCallback(
    (stack: readonly StackRoute[]) => {
      stackRef.current = stack;
      routeMemory.prune(new Set(stack.map((route) => route.key)));
      const top = topScreenOf(stack);
      if (splitActive && top !== undefined) setTopScreenId(top.screenId);
    },
    [routeMemory, splitActive, setTopScreenId],
  );
  return { narrowStack, select, onStackChange };
}
