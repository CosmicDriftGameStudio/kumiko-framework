import type { InitialState, NavigationState } from "@react-navigation/native";
import type { DetailSectionTarget } from "./detail-section-context.ts";
import type { ScreenParams } from "./navigation.tsx";
import { HOME_SCREEN_ID } from "./shell-shared.ts";

/** One page of a navigation stack, with the key its route memory hangs on. */
export type StackRoute =
  | { readonly key: string; readonly name: "screen"; readonly params: ScreenParams }
  | {
      readonly key: string;
      readonly name: "rowDetail";
      readonly params: { readonly detailKey: string };
    }
  | { readonly key: string; readonly name: "detailSection"; readonly params: DetailSectionTarget };

type ScreenRoute = Extract<StackRoute, { readonly name: "screen" }>;

const HOME_ROUTE_KEY = "screen-home";

// A detail section carries a screenId too but is a page of its record, not a screen the plan may return to.
export function isScreenParams(value: unknown): value is ScreenParams {
  return (
    typeof value === "object" &&
    value !== null &&
    "screenId" in value &&
    typeof value.screenId === "string" &&
    !("sectionId" in value)
  );
}

function isRowDetailParams(value: unknown): value is { readonly detailKey: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "detailKey" in value &&
    typeof value.detailKey === "string"
  );
}

function isDetailSectionTarget(value: unknown): value is DetailSectionTarget {
  return (
    typeof value === "object" &&
    value !== null &&
    "screenId" in value &&
    typeof value.screenId === "string" &&
    "sectionId" in value &&
    typeof value.sectionId === "string" &&
    "title" in value &&
    typeof value.title === "string"
  );
}

export function stackOfState(state: NavigationState): readonly StackRoute[] {
  return state.routes.flatMap((route): StackRoute[] => {
    if (route.name === "screen" && isScreenParams(route.params)) {
      return [{ key: route.key, name: "screen", params: route.params }];
    }
    if (route.name === "rowDetail" && isRowDetailParams(route.params)) {
      return [{ key: route.key, name: "rowDetail", params: route.params }];
    }
    if (route.name === "detailSection" && isDetailSectionTarget(route.params)) {
      return [{ key: route.key, name: "detailSection", params: route.params }];
    }
    return [];
  });
}

export function initialStateOf(stack: readonly StackRoute[]): InitialState {
  return { routes: stack.map(({ key, name, params }) => ({ key, name, params })) };
}

function isScreenRoute(route: StackRoute): route is ScreenRoute {
  return route.name === "screen";
}

/** The page whose screen the stack shows on top, skipping detail pages of its records. */
export function topScreenOf(stack: readonly StackRoute[]): ScreenParams | undefined {
  return stack.filter(isScreenRoute).at(-1)?.params;
}

/** The narrow stack minus its start page, from the first screen on: what the wide detail column continues with. */
export function detailStackOfNarrow(
  stack: readonly StackRoute[],
): readonly StackRoute[] | undefined {
  const first = stack.findIndex(
    (route) => isScreenRoute(route) && route.params.screenId !== HOME_SCREEN_ID,
  );
  return first === -1 ? undefined : stack.slice(first);
}

/** The wide detail stack with the start page below it, so back walks the history and ends on the start page. */
export function narrowStackOfDetail(detail: readonly StackRoute[]): readonly StackRoute[] {
  const first = detail[0];
  if (first !== undefined && isScreenRoute(first) && first.params.screenId === HOME_SCREEN_ID) {
    return detail;
  }
  return [{ key: HOME_ROUTE_KEY, name: "screen", params: { screenId: HOME_SCREEN_ID } }, ...detail];
}

/** The stack a layout starts with when it has nothing to carry over: one page. */
export function stackOfRoute(key: string, params: ScreenParams): readonly StackRoute[] {
  return [{ key, name: "screen", params }];
}
