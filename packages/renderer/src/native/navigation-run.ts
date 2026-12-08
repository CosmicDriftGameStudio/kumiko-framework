import { CommonActions, type NavigationAction, StackActions } from "@react-navigation/native";
import { runAsAppInitiatedLeave } from "./app-initiated-leave.ts";
import type { ScreenParams } from "./navigation.tsx";
import {
  type BufferedNavigation,
  entriesDownTo,
  type PlanRoute,
  planNavigation,
} from "./navigation-plan.ts";

export type Dispatcher = { readonly dispatch: (action: NavigationAction) => void };

export type StackPosition = {
  readonly routes: readonly PlanRoute[];
  readonly keys: readonly string[];
  readonly currentKey: string;
};

export function runNavigation(
  dispatcher: Dispatcher,
  position: StackPosition | undefined,
  buffered: BufferedNavigation<ScreenParams>,
  currentIsSheet: boolean,
  fromScreen: boolean,
): void {
  const dispatch = (): void => dispatchNavigation(dispatcher, position, buffered, currentIsSheet);
  // A screen navigates after its own save or delete, so its form lets that leave through; a navigation from
  // outside the screens (a tapped notification) is not the form's doing and still asks.
  if (fromScreen) runAsAppInitiatedLeave(dispatch);
  else dispatch();
}

function dispatchNavigation(
  dispatcher: Dispatcher,
  position: StackPosition | undefined,
  { kind, target }: BufferedNavigation<ScreenParams>,
  currentIsSheet: boolean,
): void {
  if (kind === "replace") {
    dispatcher.dispatch(StackActions.replace("screen", target));
    return;
  }
  const plan =
    position === undefined
      ? ({ kind: "push" } as const)
      : planNavigation(position.routes, position.currentKey, target, currentIsSheet);
  if (plan.kind === "pop") {
    if (target.searchParams !== undefined) {
      dispatcher.dispatch({
        ...CommonActions.setParams({ searchParams: target.searchParams }),
        source: plan.targetKey,
      });
    }
    // A row's detail page lies between a list and the sheet opened from it. The plan does not
    // see it; left standing, it would show the row as it was before the action.
    const count =
      position === undefined
        ? undefined
        : entriesDownTo(position.keys, position.currentKey, plan.targetKey);
    dispatcher.dispatch(StackActions.pop(count ?? plan.count));
    return;
  }
  dispatcher.dispatch(
    plan.kind === "replace"
      ? StackActions.replace("screen", target)
      : StackActions.push("screen", target),
  );
}
