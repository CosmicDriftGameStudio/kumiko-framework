import type { ReactNode } from "react";
import type {
  StepSelectability,
  StepSelectionState,
  StepStatus,
} from "./headless/step-list-selection.ts";
import type { StatusBadgeOptionTone } from "./status-tone.ts";

export type { StepSelectability, StepStatus } from "./headless/step-list-selection.ts";

// Same union as the web StatusBadgeTone; defined here so the step-list
// contract does not depend on web/.
export type StepListStatusTone = StatusBadgeOptionTone | "info" | "violet";

export type StepAction = {
  readonly id: string;
  readonly label: string;
  readonly onClick: () => void;
  readonly variant?: "primary" | "secondary" | "ghost";
  readonly disabled?: boolean;
  readonly pending?: boolean;
};

export type StepTag = {
  readonly label: string;
  readonly tone?: "accent" | "muted" | "warn" | "ok" | "bad";
  /** A note about the step's history (e.g. just changed) reads after what it waits for. */
  readonly afterWaiting?: boolean;
  /** Sits in the right column of the row, above a trailing link (e.g. a risk chip over "Preview"). */
  readonly side?: true;
};

export type StepListItem = {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly status: StepStatus;
  /** Shown for "locked" as muted tag "Wartet auf: ..." and as the icon's accessible name. */
  readonly lockedReason?: string;
  readonly tags?: readonly StepTag[];
  readonly meta?: string;
  readonly link?: {
    readonly label: string;
    readonly href?: string;
    readonly onClick?: () => void;
    /** "below" puts an action that changes the step (e.g. taking a rejection back) under its text; default is the trailing link to what the step made. */
    readonly placement?: "trailing" | "below";
  };
  /** Where the step comes from, e.g. "Quelle: Seite 3, § 5" (caller-localized); each renders as a link under the description. */
  readonly sources?: readonly StepSource[];
  /** Marks the step the reader is looking at (warm background). */
  readonly highlighted?: boolean;
  /** Read only when the list has `selection`. Default: selectable while open or locked, otherwise none. */
  readonly selectable?: StepSelectability;
  /** Ids of prerequisite steps; selecting this step selects them too. */
  readonly dependsOn?: readonly string[];
  /** Rendered only while status is "open". */
  readonly actions?: readonly StepAction[];
};

export type StepSource = {
  readonly label: string;
  readonly onClick: () => void;
};

export type StepRowSelection = {
  readonly state: StepSelectionState;
  /** The checkbox replaces the status icon of a selectable row. */
  readonly compact?: true;
  readonly onToggle: () => void;
};

export type StepSelectionAction = {
  readonly id: string;
  /** Without a number: the list appends " (n)" with the effective selection size (see `labelForCount`). */
  readonly label: string;
  /** Replaces the appended " (n)": the label for the effective selection size. The action is disabled at 0. */
  readonly labelForCount?: (count: number) => string;
  /** No counter, never disabled by an empty selection (e.g. "Review one by one"); `onClick` still gets the selection. */
  readonly ignoresSelection?: true;
  /** Receives the effective selection in list order, prerequisites included. */
  readonly onClick: (stepIds: readonly string[]) => void;
  readonly variant?: "primary" | "secondary" | "ghost";
  readonly disabled?: boolean;
  readonly pending?: boolean;
};

export type StepListSelection = {
  /** Explicitly chosen step ids (controlled); prerequisites are added on top. */
  readonly selectedIds: readonly string[];
  readonly onSelectionChange: (selectedIds: readonly string[]) => void;
  /** Replace `footerActions` while at least one step is selected. */
  readonly actions: readonly StepSelectionAction[];
  /** Phone-card style: no select-all row, the actions stay visible at 0 selected (disabled unless `ignoresSelection`), a muted header and left-aligned footer. */
  readonly compact?: true;
};

export type StepListProps = {
  readonly title: string;
  /** Second line under the title, e.g. who completed the list and when. */
  readonly subtitle?: string;
  /** Badge next to the title, e.g. "Erledigt" for a finished list. */
  readonly status?: { readonly label: string; readonly tone: StepListStatusTone };
  readonly steps: readonly StepListItem[];
  /** Footer row: a ghost action for the whole list next to the primary next-step action. */
  readonly footerActions?: readonly StepAction[];
  /** Quiet line under the footer actions, e.g. "Nothing is saved without you." */
  readonly footerNote?: string;
  /** Show only the first n steps plus "und k weitere Schritte" (expands on click). */
  readonly collapsedAfter?: number;
  /** "always" (default) folds after `collapsedAfter`; "overflow" folds a `fill` list only when its steps do not fit its height, then shows as many as fit but at least `collapsedAfter`. */
  readonly collapseWhen?: "always" | "overflow";
  /** "ai" (default) = AiSurface background, "plain" = no background. */
  readonly surface?: "ai" | "plain";
  /** Stretch to the container height: steps scroll in the middle, the footer stays pinned at the bottom. */
  readonly fill?: boolean;
  /** "full" (default) = "x von y erledigt" plus bar, "count" = only the count, "total" = only "n steps" (rejected ones left out), "none" = neither, e.g. when `status` already says the list is done. */
  readonly progress?: "full" | "count" | "total" | "none";
  readonly emptyContent?: ReactNode;
  /** Adds a checkbox per selectable step, a select-all row and selection footer actions. */
  readonly selection?: StepListSelection;
  /** On a phone the list reads as a card: the header sits inside the surface and the steps in a framed white box. */
  readonly phoneCard?: boolean;
  readonly testId?: string;
};
