import { createContext, useContext } from "react";
import type { NavRoute } from "../app/nav.tsx";
import type { GapBoard } from "./gaps.ts";

export const HOME_SCREEN_ID = "__home";

/** The account page: not a schema screen, the shell draws it itself. */
export const ACCOUNT_SCREEN_ID = "__account";

export const GapBoardContext = createContext<GapBoard | undefined>(undefined);

export function useGapBoard(): GapBoard {
  const board = useContext(GapBoardContext);
  if (board === undefined) throw new Error("useGapBoard: no KumikoNativeApp above this component");
  return board;
}

export function routeKey(route: NavRoute | undefined): string {
  return route?.screenId ?? HOME_SCREEN_ID;
}
