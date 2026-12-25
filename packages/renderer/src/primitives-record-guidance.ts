import type {
  DashboardChartSpec,
  NavIconKey,
  SelectOptionTone,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { CellLink } from "./headless/index.ts";

/** Path above a record header; an item with a `link` is a link, the last item without one names the current record. */
export type RecordBreadcrumbProps = {
  readonly items: readonly { readonly label: string; readonly link?: CellLink }[];
  readonly ariaLabel: string;
  readonly testId?: string;
};

/** One emphasized sentence below a record header; `tone` sets the accent color. */
export type RecordSummaryProps = {
  readonly text: string;
  /** Shown instead of `text` below the sm breakpoint. */
  readonly narrowText?: string;
  readonly tone?: SelectOptionTone;
  /** Leads the sentence; the sentence then has no bordered box. */
  readonly icon?: NavIconKey;
  readonly testId?: string;
};

/** Grid of image tiles; each tile shows a stored file and its own action buttons underneath. */
export type PhotoGridProps = {
  readonly tiles: readonly {
    readonly id: string;
    /** FileRef id of the image; a tile without one shows a placeholder. */
    readonly imageId?: string;
    /** http(s) URL of the image, used when the tile has no `imageId`. */
    readonly imageUrl?: string;
    readonly caption?: string;
    /** Bold text under the image; with `title`, `meta` or `text` the actions stand on their own row below. */
    readonly title?: string;
    /** Muted line under the title. */
    readonly meta?: string;
    /** Italic text under the meta line. */
    readonly text?: string;
    /** Short text shown as a warn badge on the image's top left. */
    readonly badge?: string;
    /** Moves the tile to the front on a phone (below `sm`); the DOM order stays. */
    readonly leadsOnNarrow?: true;
    readonly actions?: ReactNode;
  }[];
  readonly testId?: string;
};

/** Vertical numbered steps joined by a line; each step has a title, an optional status pill and
 *  a description line. */
export type StepListProps = {
  readonly items: readonly {
    readonly id: string;
    readonly title: string;
    readonly status?: string;
    readonly statusTone?: SelectOptionTone;
    readonly description?: string;
  }[];
  readonly testId?: string;
};

/** Chart of a record screen: `data` is the value the chart kind expects from a dashboard chart
 *  query (e.g. `{ points, windowStartMs, windowEndMs }` for "timeseries"); labels are translated
 *  by the primitive. A platform without a chart implementation leaves the primitive out. */
export type ChartProps = {
  readonly spec: DashboardChartSpec;
  readonly data: unknown;
  readonly label: string;
  /** Only for chart "timeseries": dashed horizontal line at `value` (same unit as the points),
   *  captioned with the already translated `label`. The scale always includes it. */
  readonly referenceLine?: { readonly value: number; readonly label: string };
  readonly testId?: string;
};

/** "Next steps" panel; an item's `reason` sits behind a toggle labelled `reasonLabel`. */
export type RecordStepsProps = {
  readonly title: string;
  readonly subtitle?: string;
  /** Shown instead of the list when there are no items. */
  readonly emptyLabel: string;
  readonly reasonLabel: string;
  /** Below the sm breakpoint only this many steps show; the rest sits behind a toggle. */
  readonly narrowLimit?: number;
  /** Toggle label for the hidden steps; receives their count. */
  readonly moreLabel?: (hiddenCount: number) => string;
  readonly lessLabel?: string;
  /** Label before the further actions of each item. */
  readonly moreActionsLabel?: string;
  readonly items: readonly {
    readonly id: string;
    readonly title: string;
    /** Replaces `title` below the sm breakpoint. */
    readonly narrowTitle?: string;
    readonly detail?: string;
    /** Replaces `detail` below the sm breakpoint. */
    readonly narrowDetail?: string;
    readonly tone?: SelectOptionTone;
    /** `true` leads the row with a green check, `false` with a yellow circle; without it the row has no icon. */
    readonly done?: boolean;
    readonly reason?: string;
    /** With `reason`: the box stands open from `sm` up. */
    readonly reasonOpen?: true;
    /** Bold lead-in of the reason paragraph. */
    readonly reasonTitle?: string;
    /** Main action: a small button on the title row. */
    readonly actions?: ReactNode;
    /** Further actions as text links on the title row, before the main action; hidden below sm. */
    readonly moreActions?: ReactNode;
  }[];
  /** Total number of steps, shown small beside the heading even when `narrowLimit` shortens the list. */
  readonly count?: number;
  /** The panel stands inside a tab, after its sections: no page padding of its own. */
  readonly inTab?: true;
  readonly testId?: string;
};

/** Emphasized "what next" box of a record: the headline side and a contact side; a missing value drops only itself. */
export type RecordNextStepProps = {
  readonly next?: {
    readonly title: string;
    readonly headline: string;
    readonly due?: { readonly text: string; readonly tone?: "bad" | "warn" };
    readonly note?: string;
  };
  readonly contact?: {
    readonly title?: string;
    readonly phone?: string;
    readonly action?: ReactNode;
  };
  readonly testId?: string;
};

/** Feed of past entries, newest as given; long texts fold behind `moreLabel`. */
export type HistoryListProps = {
  readonly items: readonly {
    readonly id: string;
    readonly icon?: NavIconKey;
    readonly title: string;
    readonly text: string;
    readonly date?: string;
    readonly actions?: ReactNode;
  }[];
  readonly moreLabel: string;
  readonly lessLabel: string;
  readonly testId?: string;
};

/** Content that starts closed behind its title and opens by click or keyboard. */
export type DisclosureProps = {
  readonly title: string;
  /** Sit in the title's row, only while open. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
  /** Opens the content, e.g. to show an error inside it; it stays open afterwards. */
  readonly reveal?: true;
  readonly testId?: string;
};
