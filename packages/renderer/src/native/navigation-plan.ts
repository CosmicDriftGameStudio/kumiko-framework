export type SearchParams = Readonly<Record<string, string>>;

export type RouteIdentity = {
  readonly workspaceId?: string | undefined;
  readonly screenId: string;
  readonly entityId?: string | undefined;
};

export type PlanTarget = RouteIdentity & { readonly searchParams?: SearchParams | undefined };

export type PlanRoute = { readonly key: string; readonly target: RouteIdentity };

export type NavigationPlan =
  | { readonly kind: "pop"; readonly count: number; readonly targetKey: string }
  | { readonly kind: "replace" }
  | { readonly kind: "push" };

function isSameRoute(a: RouteIdentity, b: RouteIdentity): boolean {
  return a.workspaceId === b.workspaceId && a.screenId === b.screenId && a.entityId === b.entityId;
}

/** A target already below the current entry is returned to, not stacked again; a sheet is replaced, not covered. */
export function planNavigation(
  routes: readonly PlanRoute[],
  currentKey: string,
  next: RouteIdentity,
  currentIsSheet: boolean,
): NavigationPlan {
  const currentIndex = routes.findIndex((route) => route.key === currentKey);
  for (let index = currentIndex - 1; index >= 0; index--) {
    const candidate = routes[index];
    if (candidate !== undefined && isSameRoute(candidate.target, next)) {
      return { kind: "pop", count: currentIndex - index, targetKey: candidate.key };
    }
  }
  return currentIsSheet && currentIndex >= 0 ? { kind: "replace" } : { kind: "push" };
}

/** `null` removes a key. */
/** Stack entries from the current one down to the target, counting those a plan does not see. */
export function entriesDownTo(
  keys: readonly string[],
  currentKey: string,
  targetKey: string,
): number | undefined {
  const current = keys.indexOf(currentKey);
  const target = keys.indexOf(targetKey);
  return current === -1 || target === -1 ? undefined : current - target;
}

export function mergeSearchParams(
  base: SearchParams,
  updates: Readonly<Record<string, string | null>>,
): SearchParams {
  const merged: Record<string, string> = { ...base };
  for (const [key, value] of Object.entries(updates)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  return merged;
}

export type BufferedKind = "push" | "replace";

export type BufferedNavigation<T extends PlanTarget> = {
  readonly kind: BufferedKind;
  readonly target: T;
};

export type NavigationBuffer<T extends PlanTarget> = {
  readonly queue: (kind: BufferedKind, target: T) => void;
  /** True when a queued target took the update; false when none is waiting. */
  readonly mergeSearchParams: (updates: Readonly<Record<string, string | null>>) => boolean;
};

// The web updates the URL right after navigating; native has no URL, so the params of that
// same tick belong to the target, not to the entry that is being left.
export function createNavigationBuffer<T extends PlanTarget>(
  execute: (navigation: BufferedNavigation<T>) => void,
): NavigationBuffer<T> {
  let pending: BufferedNavigation<T> | undefined;
  const flush = (): void => {
    const waiting = pending;
    pending = undefined;
    if (waiting !== undefined) execute(waiting);
  };
  return {
    queue: (kind, target) => {
      flush();
      pending = { kind, target };
      queueMicrotask(flush);
    },
    mergeSearchParams: (updates) => {
      if (pending === undefined) return false;
      const base = pending.target.searchParams ?? {};
      pending = {
        kind: pending.kind,
        target: { ...pending.target, searchParams: mergeSearchParams(base, updates) },
      };
      return true;
    },
  };
}
