import type { Animated } from "react-native";
import type { SFSymbol } from "sf-symbols-typescript";

/** One entry of a button's system menu. */
export type HeaderMenuEntrySpec = {
  readonly key: string;
  readonly label: string;
  readonly symbol?: SFSymbol;
  /** The neutral symbol key behind `symbol`, for menus the core draws through the system controls. */
  readonly iconKey?: string;
  /** Tells equal labels apart: shown beneath the label. */
  readonly subtitle?: string;
  /** Entries of one section stand together under this title, like an inline menu section. */
  readonly section?: string;
  /** Drawn with a check mark: the option is chosen. */
  readonly checked?: boolean;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

/** One system button in the right of the navigation header. */
export const CREATE_BUTTON_KEY = "create";

export type HeaderButtonSpec = {
  readonly key: string;
  readonly label: string;
  /** The button opens this menu instead of pressing; `onPress` is then unused. */
  readonly menu?: readonly HeaderMenuEntrySpec[];
  readonly symbol?:
    | "plus"
    | "checkmark"
    | "info.circle"
    | "questionmark.circle"
    | "ellipsis.circle"
    | "line.3.horizontal.decrease.circle"
    | "line.3.horizontal.decrease.circle.fill";
  /** The neutral symbol key behind `symbol`, for the bar Android draws itself. */
  readonly iconKey?: string;
  /** Android tints the button: a filter is in effect. */
  readonly active?: boolean;
  /** iPad: the sheet this button opens hangs at the button as a popover instead of standing in the middle. */
  readonly opensPopover?: boolean;
  readonly emphasis?: "prominent";
  /** Drawn red: the action cannot be undone. */
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

/** Ends a mode that took over the bar. */
export const DONE_BUTTON_KEY = "done";

export function doneButtonSpec(label: string, onPress: () => void): HeaderButtonSpec {
  return {
    key: DONE_BUTTON_KEY,
    label,
    symbol: "checkmark",
    iconKey: "check",
    emphasis: "prominent",
    onPress,
  };
}

/** The system search field of the navigation header. */
export type HeaderSearchSpec = {
  readonly placeholder: string | undefined;
  readonly onChangeText: (text: string) => void;
  /** "stacked" keeps the field below the large title, as a sidebar draws it; default lets the system place it. */
  readonly placement?: "stacked";
};

/** Android: while rows are selected the bar shows the count between a close cross and the selection's actions. */
export type HeaderSelectionSpec = {
  readonly title: string;
  readonly endLabel: string;
  readonly onEnd: () => void;
  readonly deleteAction?: { readonly label: string; readonly onPress: () => void };
  readonly overflowLabel: string;
  readonly overflow: readonly HeaderMenuEntrySpec[];
};

export const SELECTION_END_KEY = "selection:end";
export const SELECTION_DELETE_KEY = "selection:delete";

/** Scroll distance in which Android's large title leaves the page and the bar takes over its small title. */
export const LARGE_TITLE_HEIGHT = 64;

/** Android: the page shows a large title that collapses into the bar's small title while the list scrolls. */
export type HeaderCollapseSpec = {
  readonly title: string;
  readonly scrollY: Animated.Value;
  /** The bar's fill: its resting surface, and surfaceContainer once the page has scrolled. */
  readonly barFill: string;
  readonly collapsed: boolean;
};

/** What a page with a large title gets from its stack entry: the scroll offset to feed and the switch to turn the collapse on. */
export type CollapsingControl = {
  readonly scrollY: Animated.Value;
  readonly title: string;
  readonly setActive: (active: boolean) => void;
};

export type HeaderSpec = {
  /** A text button apart from the others, at the left on iOS; Android lists use a menu entry instead. */
  readonly leading?: HeaderButtonSpec;
  readonly buttons?: readonly HeaderButtonSpec[];
  readonly search?: HeaderSearchSpec;
  readonly selection?: HeaderSelectionSpec;
  readonly collapse?: HeaderCollapseSpec;
};

/** The system search field draws its own magnifier; a trailing ellipsis in the hint only repeats it. */
export const searchHintOf = (text: string): string => {
  let end = text.length;
  while (end > 0 && (text[end - 1] === "." || text[end - 1] === "…")) end -= 1;
  return text.slice(0, end);
};
