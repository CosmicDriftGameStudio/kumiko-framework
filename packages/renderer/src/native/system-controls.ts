import { type ComponentType, createContext, type ReactNode, useContext } from "react";

/** SF Symbol names the core asks for; the binding draws them. */
export type NativeSymbolName = "chevron.right" | "chevron.up.chevron.down" | "checkmark";

export type SystemMenuAction = {
  readonly id: string;
  readonly title: string;
  readonly destructive?: boolean;
  /** Shown with a check mark. */
  readonly checked?: boolean;
  readonly disabled?: boolean;
};

export type SystemSwipeAction = {
  readonly id: string;
  readonly label: string;
  readonly destructive: boolean;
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
    readonly children: ReactNode;
  }>;
  /** Wraps a row: swiping it left reveals the actions. */
  readonly SwipeRow?: ComponentType<{
    readonly actions: readonly SystemSwipeAction[];
    readonly children: ReactNode;
  }>;
  readonly Symbol?: ComponentType<{
    readonly name: NativeSymbolName;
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
