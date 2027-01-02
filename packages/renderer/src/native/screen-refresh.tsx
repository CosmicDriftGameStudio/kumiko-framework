import {
  createContext,
  type ReactElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { RefreshControl, type RefreshControlProps } from "react-native";
import { usePageVisibility } from "../context/page-visibility-context.tsx";
import { rendererWarn } from "../dev-console.ts";

type Refetch = () => Promise<void>;

export type ScreenRefresh = {
  /** Lets a query take part in the screen's reload; the returned function takes it out again. */
  readonly register: (refetch: Refetch) => () => void;
};

/** Without a provider a query is reloaded by nobody but its own triggers. */
export const ScreenRefreshContext = createContext<ScreenRefresh | undefined>(undefined);

export type ScreenRefreshHandle = {
  readonly registry: ScreenRefresh;
  readonly pullToRefresh: ReactElement<RefreshControlProps>;
  readonly reload: () => Promise<void>;
};

/**
 * Every query of one screen reloads together: on pulling the screen down and, when this hook owns the
 * trigger (`reloadOnForeground`), once when the app comes back from the background.
 */
export function useScreenRefresh(reloadOnForeground: boolean): ScreenRefreshHandle {
  const queries = useRef(new Set<Refetch>());
  const [refreshing, setRefreshing] = useState(false);
  const registry = useMemo<ScreenRefresh>(
    () => ({
      register: (refetch) => {
        queries.current.add(refetch);
        return () => {
          queries.current.delete(refetch);
        };
      },
    }),
    [],
  );
  const reloadAll = useCallback(async () => {
    // `async` turns a synchronous throw into a rejection; every refetch still starts in the same tick.
    const results = await Promise.allSettled(
      [...queries.current].map(async (refetch) => refetch()),
    );
    for (const result of results) {
      if (result.status === "rejected") rendererWarn("A screen refetch failed", result.reason);
    }
  }, []);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await reloadAll();
    } finally {
      setRefreshing(false);
    }
  }, [reloadAll]);

  const pageVisibility = usePageVisibility();
  useEffect(() => {
    if (!reloadOnForeground) return;
    let wasHidden = pageVisibility.getSnapshot() === "hidden";
    return pageVisibility.subscribe(() => {
      const hidden = pageVisibility.getSnapshot() === "hidden";
      if (wasHidden && !hidden) void reloadAll();
      wasHidden = hidden;
    });
  }, [pageVisibility, reloadAll, reloadOnForeground]);

  const pullToRefresh = (
    <RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} />
  );
  return { registry, pullToRefresh, reload: reloadAll };
}

/** Takes a query into the reload of the screen it sits on. */
export function useRegisterRefetch(refetch: Refetch): void {
  const screen = useContext(ScreenRefreshContext);
  useEffect(() => screen?.register(refetch), [screen, refetch]);
}
