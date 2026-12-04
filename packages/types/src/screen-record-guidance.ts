import type { FieldCondition } from "./field-state-conditions.ts";
import type { SelectOptionTone } from "./fields.ts";
import type { IconKey } from "./nav-icon.ts";
import type { RowAction } from "./screen-entity-list.ts";

// Guidance blocks of a projectionDetail screen. `field` names a column of the
// query row; the column holds the wire shape documented per block.

export type RecordBreadcrumbItem = {
  readonly label: string;
  /** With `id`, the item links to that record's detail screen when the user may open it. */
  readonly entity?: string;
  readonly id?: string;
};

/**
 * A banner or step action. `hideIcon` keeps the icon out of the drawn button (text only); it
 * stays registered for the `screen/action-icon` rule and for icon-only or menu renderings.
 */
export type RecordGuidanceAction = RowAction & {
  readonly hideIcon?: true;
  /** i18n key shown as the button label below `sm` (a shorter word, e.g. "Plan" for "Plan handover"). */
  readonly narrowLabel?: string;
};

/** Values for the `{name}` placeholders of a server-sent i18n key. */
export type RecordTextParams = Readonly<Record<string, string | number>>;

export type RecordNotice = {
  readonly title: string;
  /** i18n key of the title; the client translates it with `params`, `title` stays the fallback for a missing key. */
  readonly i18nKey?: string;
  readonly text?: string;
  /** i18n key of the text, translated with `params`; `text` is the fallback. */
  readonly textI18nKey?: string;
  readonly params?: RecordTextParams;
  /** Shown instead of `title` below `sm`. */
  readonly narrowTitle?: string;
  /** Shown instead of `text` below `sm`. */
  readonly narrowText?: string;
  readonly tone?: SelectOptionTone;
  /** Marks a running process: the banner icon becomes a spinner so the user sees work in progress instead of a static state. */
  readonly busy?: true;
  // Extra row fields feed the banner actions' show/enabled predicates only; they are never rendered.
  readonly [field: string]: unknown;
};

export type RecordStep = {
  readonly id: string;
  readonly title: string;
  /** i18n key of the title; the client translates it with `params`, `title` stays the fallback for a missing key. */
  readonly i18nKey?: string;
  /** i18n key of the detail, translated with `params`; `detail` is the fallback. */
  readonly detailI18nKey?: string;
  readonly params?: RecordTextParams;
  /** Shown instead of `title` below `sm`. */
  readonly narrowTitle?: string;
  readonly detail?: string;
  /** Shown instead of `detail` below `sm`. */
  readonly narrowDetail?: string;
  readonly tone?: SelectOptionTone;
  /** Only with `RecordStepsSpec.placement`: `true` draws a green check before the title, `false` a yellow circle, instead of the plain row. */
  readonly done?: boolean;
  /** Explanation behind a toggle next to the step. */
  readonly why?: string;
  /** With `why`: the explanation stands open as a box under the step from `sm` up; the toggle closes it. */
  readonly whyOpen?: true;
  /** Bold lead-in of the `why` paragraph. */
  readonly whyTitle?: string;
  // Extra row fields feed the step actions' show/enabled predicates only; they are never rendered.
  readonly [field: string]: unknown;
};

/** Path above the header; `field` holds `RecordBreadcrumbItem[]`. */
export type RecordBreadcrumbSpec = { readonly field: string };

/** One emphasized sentence below the header; `field` holds a string. */
export type RecordSummarySpec = {
  readonly field: string;
  /** Row field holding a SelectOptionTone for the sentence's accent. */
  readonly toneField?: string;
  /** Row field with a shorter sentence shown instead of `field` below `sm`. */
  readonly narrowField?: string;
  /** Draws the sentence as plain text led by this icon (e.g. "sparkles" for an AI statement) instead of the bordered box. */
  readonly icon?: IconKey;
  /** Section ids of the tabs the sentence shows on, so a tab-specific statement does not hover over unrelated tabs. Like a header action's `showOnTabs`, it stays hidden while no tab is active. Needs `layout.mode: "tabs"`; ids must exist. */
  readonly showOnTabs?: readonly string[];
  /** `"after-metrics"` draws the sentence below the metric band instead of above it (with a page header and title block); without a page header the sentence stands after the metrics anyway. Needs `metrics` on the screen. */
  readonly placement?: "after-metrics";
};

export type RecordBannerSpec = {
  /** Holds `RecordNotice | null`; null shows no banner. */
  readonly field: string;
  /** Draws the notice without the tone icon. */
  readonly iconless?: true;
  /** `"stacked"` draws the title as a bold line above the text instead of the muted inline title, for banners whose title carries the message. */
  readonly layout?: "stacked";
  readonly actions?: readonly RecordGuidanceAction[];
};

export type RecordStepsSpec = {
  /** Holds `RecordStep[]`. */
  readonly field: string;
  /** Draws the panel as a card inside the named tab, after that tab's sections, instead of above the tab strip; it then shows on that tab only. Needs `layout.mode: "tabs"` and an existing tab id; excludes `progress.placement: "beside-steps"`. A step action that opens another tab is a `navigate` action with `tab` to this screen. */
  readonly placement?: { readonly tab: string };
  /** i18n key, default `kumiko.detail.steps.title`. */
  readonly title?: string;
  /** Record field with a plain-text subtitle. */
  readonly subtitleField?: string;
  /** i18n key for an empty list, default `kumiko.detail.steps.empty`. */
  readonly emptyLabel?: string;
  /** Below `sm` only the first n steps show; the rest sits behind a "k more steps" toggle. */
  readonly narrowLimit?: number;
  /** Plural base key for the toggle of the hidden rest: define `<key>.one` and `<key>.other` (the latter with `{count}`). Default `kumiko.detail.steps.more`. */
  readonly narrowMoreLabel?: string;
  /** i18n key of a short label before each step's further actions ("Clarify first?"). */
  readonly moreActionsLabel?: string;
  /** @deprecated No effect, the reason is always visible: a disabled step or banner action shows its `disabledReason` as a muted line under the button. Kept so existing screens still typecheck. */
  readonly disabledReasonVisible?: true;
  /** The whole panel is drawn only while the condition holds on the record. Default: always. */
  readonly visibleWhen?: Exclude<FieldCondition, boolean>;
  readonly actions?: readonly RecordGuidanceAction[];
};

export type RecordProgressStep = {
  readonly id: string;
  readonly label: string;
  /** i18n key of the label; the client translates it with `params`, `label` stays the fallback for a missing key. */
  readonly i18nKey?: string;
  readonly done: boolean;
  readonly detail?: string;
  /** i18n key of the detail, translated with `params`; `detail` is the fallback. */
  readonly detailI18nKey?: string;
  readonly params?: RecordTextParams;
};

/** A process chain the record is part of. `currentIndex` points at the first open step. */
export type RecordProgress = {
  readonly title: string;
  readonly steps: readonly RecordProgressStep[];
  readonly currentIndex: number;
};

export type RecordProgressSpec = {
  /** Holds `RecordProgress[]`; an empty array shows no block. */
  readonly field: string;
  /** "beside-steps": the chains sit as a vertical stage list in a 4/12 column next to the steps panel (8/12) from lg, stacked below it under lg. Needs `steps`; without it the chains keep their own row. */
  readonly placement?: "beside-steps";
  /** Leaves the chains out below `sm`. */
  readonly hideOnNarrow?: true;
};
