import type { NavIconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import { type ComponentType, createContext, type ReactNode, useContext } from "react";

/** Neutral symbol keys: the menu icon vocabulary plus the one the core draws itself; the binding maps them to its glyphs. */
export type NativeSymbolName = NavIconKey | "chevron-up-down";

export type SystemMenuAction = {
  readonly id: string;
  readonly title: string;
  readonly destructive?: boolean;
  /** Shown with a check mark. */
  readonly checked?: boolean;
  readonly disabled?: boolean;
  /** Neutral symbol key. */
  readonly symbol?: string;
};

export type SystemSwipeAction = {
  readonly id: string;
  readonly label: string;
  /** Capsule colors resolved by the core from the theme: primary, danger or neutral grey. */
  readonly fill: string;
  readonly text: string;
  /** The action's symbol, already drawn in the text color; stands before the label. */
  readonly icon?: ReactNode;
  readonly run: () => void;
};

export type SystemHapticKind = "success" | "impact";

/**
 * Platform pieces a binding package supplies. Every entry is optional; the core draws its own
 * fallback for a missing one, so a bare React Native app stays complete.
 */
export type NativeSystemControls = {
  /** Wraps a trigger: pressing it opens the system menu (long press with `onLongPress`). */
  readonly Menu?: ComponentType<{
    readonly actions: readonly SystemMenuAction[];
    readonly onPick: (id: string) => void;
    readonly onLongPress?: boolean;
    /** The wrapper takes all the room left in its row, so a flexible child keeps its width. */
    readonly fill?: boolean;
    readonly children: ReactNode;
  }>;
  /** Wraps a row: swiping it left reveals the actions. */
  readonly SwipeRow?: ComponentType<{
    readonly actions: readonly SystemSwipeAction[];
    /** The row's background at rest and while swiped open. The control draws it; the row itself is see-through. */
    readonly fill: { readonly rest: string; readonly swiped: string };
    readonly children: ReactNode;
  }>;
  readonly Symbol?: ComponentType<{
    /** A neutral key; one the binding does not know draws nothing. */
    readonly name: string;
    readonly size: number;
    readonly color: string;
  }>;
  readonly haptic?: (kind: SystemHapticKind) => void;
  /** Wraps the whole app, e.g. for a gesture root. */
  readonly Root?: ComponentType<{ readonly children: ReactNode }>;
};

const NO_CONTROLS: NativeSystemControls = {};

export const SystemControlsContext = createContext<NativeSystemControls>(NO_CONTROLS);

export function useSystemControls(): NativeSystemControls {
  return useContext(SystemControlsContext);
}
