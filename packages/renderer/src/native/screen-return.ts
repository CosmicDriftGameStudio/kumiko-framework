import { createContext, useContext, useEffect, useRef } from "react";

type SubscribeToReturn = (onReturn: () => void) => () => void;

/** Set by a stack entry: calls back when the page is on top again after another page or a sheet covered it. Absent outside a navigation. */
export const ScreenReturnContext = createContext<SubscribeToReturn | undefined>(undefined);

type FocusEvents = {
  readonly addListener: (event: "focus" | "blur", listener: () => void) => () => void;
};

/** The first focus of a page is its arrival, not a return, so only a focus after a blur counts. */
export function returnSubscriptionOf(navigation: FocusEvents): SubscribeToReturn {
  return (onReturn) => {
    let covered = false;
    const stopBlur = navigation.addListener("blur", () => {
      covered = true;
    });
    const stopFocus = navigation.addListener("focus", () => {
      // skip: the page was not covered, this is its first focus
      if (!covered) return;
      covered = false;
      onReturn();
    });
    return () => {
      stopBlur();
      stopFocus();
    };
  };
}

// A page stays mounted below the one it opened, so what was changed there (a form sheet) is not on it yet.
export function useReloadOnReturn(reload: () => Promise<unknown>): void {
  const subscribe = useContext(ScreenReturnContext);
  // A ref, not a dependency: a new subscription would forget that the page was covered.
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(
    () =>
      subscribe?.(() => {
        void reloadRef.current();
      }),
    [subscribe],
  );
}
