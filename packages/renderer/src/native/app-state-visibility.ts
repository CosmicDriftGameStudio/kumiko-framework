import { AppState, type AppStateStatus } from "react-native";
import type { PageVisibilityState } from "../context/page-visibility-context.tsx";
import type { Store } from "../headless/index.ts";

export type AppStateSource = {
  readonly current: () => string | null | undefined;
  readonly subscribe: (listener: (state: AppStateStatus) => void) => () => void;
};

const systemAppState: AppStateSource = {
  current: () => AppState.currentState,
  subscribe: (listener) => {
    const subscription = AppState.addEventListener("change", listener);
    return () => subscription.remove();
  },
};

// iOS reports "inactive" while the app switcher or a system sheet covers it, and the screen is
// still on display then: only "background" is hidden.
function visibilityOf(state: string | null | undefined): PageVisibilityState {
  return state === "background" ? "hidden" : "visible";
}

/** The native counterpart of the document visibility store: live refetches pause in the background and catch up on return. */
export function createAppStateVisibilityStore(
  source: AppStateSource = systemAppState,
): Store<PageVisibilityState> {
  return {
    getSnapshot: () => visibilityOf(source.current()),
    subscribe: (listener) => source.subscribe(() => listener()),
  };
}
