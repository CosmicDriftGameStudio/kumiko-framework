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
  readonly onPress: () => void;
};

/** One system button in the right of the navigation header. */
export type HeaderButtonSpec = {
  readonly key: string;
  readonly label: string;
  /** The button opens this menu instead of pressing; `onPress` is then unused. */
  readonly menu?: readonly HeaderMenuEntrySpec[];
  readonly symbol?: "plus" | "checkmark" | "info.circle";
  readonly emphasis?: "prominent";
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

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

export type HeaderSpec = {
  readonly buttons?: readonly HeaderButtonSpec[];
  readonly search?: HeaderSearchSpec;
  readonly selection?: HeaderSelectionSpec;
};
