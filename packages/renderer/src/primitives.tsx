// Primitives contract. Platform-neutral: the types describe the semantic
// surface, while the concrete implementation (HTML) comes from `@cosmicdrift/kumiko-renderer/web`.
//
// Renderers (RenderEdit, RenderList, RenderField, KumikoScreen) consume only
// this context. There is NO default registry here: platform packages supply
// defaultPrimitives, which createKumikoApp passes through.
//
// Core primitives (used by Kumiko's own components):
//
//   Button    — submit/button, disabled, onClick, variant
//   Banner    — role=alert box for errors/info, with optional actions
//   Field     — label + issues around an input control
//   Input     — discriminated union for text/number/boolean/date
//   DataTable — columns + rows + onRowClick, with an internal empty state
//   EmbeddedListInput — row array + totals table for createEmbeddedListField
//   Form      — submit wrapper (<form> + onSubmit)
//   Section   — titled group of fields (Web: <fieldset>+<legend>)
//   Grid      — column-based layout within a Section
//   Text      — semantic text variants (body/small/code/required-mark)
//
// App primitives (supplied by the app developer):
//
// The `AppPrimitives` interface is empty—developers extend it through
// module augmentation with their own components. They are automatically added
// to `PrimitivesRegistry`, and `usePrimitives()` returns them with types.
// Kumiko's components do NOT use or know about them, but app code gets a
// consistent primitive vocabulary across core and custom primitives.

import type {
  ConfigCascade,
  ConfigScope,
  ConfigValueSource,
} from "@cosmicdrift/kumiko-framework/engine";
import type { FormWidth, IconKey, NavIconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  type ComponentType,
  createContext,
  type FormEvent,
  type ReactNode,
  useContext,
} from "react";
import type { CardOptions } from "./card-options.ts";
import type { EmbeddedListInputProps } from "./embedded-list-types.ts";
import type { FieldIssue, RuntimeRenderer } from "./headless/index.ts";
import type { DataAttributes, InputProps } from "./input-props.ts";
import type { MetricBandProps, MetricProps } from "./metric-types.ts";
import type { ActionMenuItemSpec } from "./primitives-action-menu-types.ts";
import type { BannerProps } from "./primitives-banner-types.ts";
import type { ButtonBaseProps } from "./primitives-button-types.ts";
import type { DataTableProps } from "./primitives-data-table-types.ts";
import type { DrawerProps } from "./primitives-drawer-types.ts";
import type { LinkProps } from "./primitives-link-types.ts";
import type {
  ChartProps,
  DisclosureProps,
  HistoryListProps,
  PhotoGridProps,
  RecordBreadcrumbProps,
  RecordNextStepProps,
  RecordStepsProps,
  RecordSummaryProps,
  StepListProps,
} from "./primitives-record-guidance.ts";
import type { StatusBadgeProps } from "./primitives-status-badge-types.ts";
import type {
  FileValueListProps,
  JsonViewProps,
  KeyValueListProps,
} from "./primitives-value-display-types.ts";
import type { StatusTone } from "./status-tone.ts";

export type {
  EmbeddedListCellType,
  EmbeddedListColumn,
  EmbeddedListInputProps,
  EmbeddedListTotal,
} from "./embedded-list-types.ts";
export type {
  DataAttributes,
  InputEndAction,
  InputFillAction,
  InputProps,
  PickedFile,
  TrailingInputAction,
} from "./input-props.ts";
export type { RuntimeRenderer };

// ---- Prop types (the primitive contract surface) ----

/** Structural marker a top-level `actions` node can carry so DefaultForm's
 *  sticky-footer split treats it as the pinned primary action even
 *  though it isn't a `Button` with `type="submit"`, e.g. the wizard's
 *  save-and-close button. */
export const STICKY_PRIMARY_ACTION_PROP = "kumikoStickyPrimaryAction" as const;

export type StickyPrimaryActionMarker = Partial<Record<typeof STICKY_PRIMARY_ACTION_PROP, boolean>>;

/** "inline" keeps a non-primary action as a visible button in the phone footer instead of the "…" menu. */
export type FooterActionRole = "back" | "primary" | "inline";

/** Tells the pinned phone footer which node is Back and which is the primary
 *  action, for buttons that are not `type="submit"` (e.g. the wizard Back). */
export const FOOTER_ACTION_ROLE_PROP = "kumikoFooterActionRole" as const;

/** Short label a footer action uses instead of its children below `sm`. */
export const NARROW_LABEL_PROP = "kumikoNarrowLabel" as const;

export type FooterActionMarker = {
  readonly [FOOTER_ACTION_ROLE_PROP]?: FooterActionRole;
  readonly [NARROW_LABEL_PROP]?: string;
};

/** Standard button. `loading` displays a spinner instead of the children and
 *  should be combined with `disabled` when the action must remain blocked until
 *  loading finishes (for example, during an async submit). Native
 *  implementations may render the spinner as an activity indicator. */
export type ButtonProps = ButtonBaseProps &
  (
    | { readonly children: ReactNode }
    | {
        readonly children?: undefined;
        readonly icon: NavIconKey;
        readonly ariaLabel: string;
      }
  );

export type FieldProps = {
  readonly id: string;
  readonly label: string;
  readonly required?: boolean;
  readonly issues?: readonly FieldIssue[];
  readonly labelAppendix?: ReactNode;
  readonly fieldAppendix?: ReactNode;
  /** Where `fieldAppendix` sits relative to the control. Default
   *  `above-control` (a disclosure panel belongs under its label-row
   *  trigger); `below-control` keeps sibling inputs on one line when the
   *  appendix is a status line or an expanded detail. */
  readonly appendixPlacement?: "above-control" | "below-control";
  /** Help text directly under the label, above the control. */
  readonly description?: ReactNode;
  /** Status pill at the right end of the label row (e.g. "Saved", "Not set"). */
  readonly status?: {
    readonly tone: StatusTone;
    readonly label: string;
    readonly testId?: string;
  };
  readonly children: ReactNode;
  /** Label layout. `stacked` (default) places the label above the control.
   *  `inline` places the control and label beside each other (box left, label
   *  right), for checkbox/switch fields (boolean), following the shadcn pattern. */
  readonly layout?: "stacked" | "inline" | "row";
  /** Marks a field whose value is set at this level (differs from the
   *  inherited one). Only `layout="row"` draws it: a 2px primary line on the
   *  row's left edge. Ignored by the other layouts. */
  readonly accent?: boolean;
  /** Collapses the visible label to `sr-only` — stays associated via
   *  `htmlFor` (no separate `aria-label` needed). For tables/grids whose
   *  column header already carries the label for each row. */
  readonly hideLabel?: boolean;
  /** Marks the field as edited relative to its saved value — the label row
   *  shows a "changed" marker. Set only in edit mode for fields present in
   *  the form's change set. */
  readonly changed?: boolean;
  readonly testId?: string;
};

/** Teil-C action-icon collapse rule: a group of more than two actions where
 *  every member carries an icon renders icon-only instead of wall-to-wall
 *  text buttons; any icon-less member keeps the whole group on text so it
 *  doesn't fall apart visually mid-group. */
export function shouldRenderActionsIconOnly(
  actions: readonly { readonly icon?: IconKey }[],
): boolean {
  return actions.length > 2 && actions.every((a) => a.icon !== undefined);
}

export type {
  BulkRowOutcome,
  DataTableBulk,
  DataTableBulkAction,
} from "./data-table-bulk-types.ts";
export type {
  DataTableDateRangeFacet,
  DataTableFacet,
  DataTableFacetChip,
} from "./data-table-facet-types.ts";
export type { DataTableRowAction } from "./data-table-row-action-types.ts";
export type {
  DataTableRowActionMode,
  DataTableSort,
  DataTableSortDir,
} from "./data-table-sort-types.ts";
export type { MetricBandProps, MetricProps } from "./metric-types.ts";
export type { ActionMenuItemSpec } from "./primitives-action-menu-types.ts";
export type { BannerProps } from "./primitives-banner-types.ts";
export type { DataTableProps, DataTableTableBlockProps } from "./primitives-data-table-types.ts";
export type { DrawerProps } from "./primitives-drawer-types.ts";
export type * from "./primitives-record-guidance.ts";
export type { StatusBadgeProps } from "./primitives-status-badge-types.ts";
export type {
  FileValueListProps,
  JsonViewProps,
  KeyValueListProps,
} from "./primitives-value-display-types.ts";

export type { FormWidth };

/** One entry of a form's "on this page" navigation: `id` matches the
 *  `SectionProps.id` of the section it scrolls to. */
export type FormSectionNavItem = {
  readonly id: string;
  readonly title: string;
};

/** Submit wrapper. Web: `<form onSubmit>`, native: a View that triggers an
 *  onSubmit callback via button press. `onSubmit` gets an abstract
 *  signature (no FormEvent) so native impls can fill it meaningfully.
 *
 *  `title`: slot in the card header. `actions`: optional slot for the
 *  primary form actions (Save, Cancel) — renders as a footer row at the
 *  end of the card (normal document flow). */
export type FormProps = {
  readonly onSubmit: (e?: FormEvent) => void;
  /** Bumped by the host each time a submit fails; the form then moves focus to
   *  its first invalid control, or brings an error banner into view when no field is invalid. */
  readonly focusFirstErrorKey?: number;
  readonly children: ReactNode;
  readonly title?: ReactNode;
  /** Optional muted subtitle below the title (e.g. "Add a new item to
   *  your catalog"), providing context in the form header rather than only
   *  a label. */
  readonly subtitle?: ReactNode;
  readonly actions?: ReactNode;
  /** Secondary, record-related actions — rendered on the left on desktop,
   *  on their own row below the primary action on a narrow viewport. */
  readonly secondaryActions?: ReactNode;
  readonly testId?: string;
  /** Max width of the form container. Default "full" — see FormWidth
   *  (`packages/types/src/screen.ts`, EditLayout.width). */
  readonly width?: FormWidth;
  /** Pins `actions` to the viewport bottom on narrow screens (`<640px`)
   *  instead of normal document flow, so it stays reachable when a virtual
   *  keyboard shrinks the visible viewport. Desktop/tablet
   *  unaffected. */
  readonly stickyActions?: boolean;
  /** Extra content rendered above the card, inside the same page padding
   *  the card itself sits in — for a host that needs its own header region
   *  (title/metrics/tabs) to share the form's left padding and width
   *  instead of rendering as unpadded siblings before it. */
  readonly headerRegion?: ReactNode;
  /** Compact content on the right of the form title, same row — status
   *  chips or allowance badges that belong to the screen, not to a field. */
  readonly titleAction?: ReactNode;
  /** Sizes the form to fill its container's height (instead of the page's
   *  natural content height) so a single scrolling child — a lone
   *  relatedList tab's table — can scroll internally instead of stretching
   *  the whole page. Set by RenderEdit for a lone relatedList tab
   *  section and for screens that fill the shell height (together with
   *  `stickyActions`: sections scroll, footer stays pinned without
   *  `position: fixed`); every other caller leaves it unset and keeps normal
   *  document-flow height. */
  readonly fillHeight?: boolean;
  /** Drops the surrounding card (bg/border/rounded, title/subtitle block,
   *  footer border) so sections+footer render as siblings of `headerRegion`
   *  on the page background instead of inside a nested card — a tabbed
   *  projectionDetail's tab content is a sibling of the head card, not its
   *  child (bedienkonzept A1), so it must look like a standalone screen
   *  instead of a form embedded in another card. Default false: unchanged
   *  card chrome. */
  readonly chromeless?: boolean;
  /** Set by RenderEdit for entityEdit/actionForm screens that fill the shell
   *  height: the form renders without a surrounding card, in a padded scroll
   *  surface with a fixed-width form column. Requires `fillHeight`; projection
   *  detail screens (which also fill the height) do not set it. */
  readonly screenForm?: boolean;
  /** Unsaved changes shown in the pinned footer (0: quiet status); omitted in create mode. `hasUnsavedChanges` is open input without a count (create mode, action forms): the native form asks before it drops it, no footer status. */
  readonly unsavedCount?: number;
  readonly hasUnsavedChanges?: boolean;
  /** Drawer-hosted forms: context box above the fields. */
  readonly summary?: { readonly title: string; readonly subtitle?: string };
  /** The form-wide error (refused save or delete), kept next to the action bar: outside the scrolling part where the bar is pinned, else directly above the buttons and scrolled into view when it appears. */
  readonly errorBanner?: ReactNode;
  /** Notice that must stay in view while the form scrolls: web renders it directly above the action bar, native at the top (above the bar on Android with a pinned bottom bar). */
  readonly liveNotice?: ReactNode;
  /** Titled sections for the "on this page" navigation next to a
   *  `screenForm`. The web impl shows it only with three or more entries. */
  readonly sectionNav?: readonly FormSectionNavItem[];
  /** Columns of a `screenForm`: `sideRail` leads (wizard step navigation), `sidebar` follows from `xl` and replaces the section navigation. */
  readonly sideRail?: ReactNode;
  readonly sidebar?: ReactNode;
};

/** Titled group of fields. Web: `<fieldset>` + `<legend>`; native
 *  implementations use a `View` with header text and may render the title as
 *  an accordion or collapsible section. */
export type SectionProps = {
  /** DOM id — the scroll target of a form's "on this page" navigation. */
  readonly id?: string;
  /** Optional; without a title, the Section renders only the grouping and no
   *  header. RenderEdit omits it when it would exactly repeat the screen title
   *  in the action bar. */
  readonly title?: string;
  /** Optional muted subtitle below the title, providing section context rather
   *  than only a label (analogous to `FormProps.subtitle`). */
  readonly subtitle?: ReactNode;
  /** Shows the subtitle only below the `lg` breakpoint: a wizard's step rail
   *  carries the same text from `lg` up. Native impls may ignore it. */
  readonly subtitleBelowLgOnly?: boolean;
  /** false hides the title below `sm`. */
  readonly titleOnNarrow?: false;
  readonly children: ReactNode;
  /** Rendered top-right in the title row — never a footer. A
   *  title-less/subtitle-less Section still draws the row when `actions`
   *  is set, so a hideTitle tabs-Section with actions isn't stranded. */
  readonly actions?: ReactNode;
  /** "settings-list": title + subtitle form a left header column and the
   *  children (field rows) the right one on `md:` and up. Default "stacked". */
  readonly layout?: "stacked" | "settings-list";
  /** "destructive" marks the Section as a warning/danger area (e.g. account
   *  deletion, restrict processing) — border color only, no content change.
   *  Default "default" (normal card border). */
  readonly variant?: "default" | "destructive";
  /** "label": the title is a small uppercase muted label and the section has no separator line above it. Default "heading". */
  readonly titleStyle?: "heading" | "label";
  /** Small muted note under the section content on `sm` and up, above it on a phone. `textNarrow` is the phone wording; without it the first sentence is bold. */
  readonly hint?: { readonly text: string; readonly textNarrow?: string; readonly testId: string };
  readonly testId?: string;
  /** Rendered left of the title, `text-muted-foreground`, same optical
   *  size as the title. No effect without a `title` — an icon alone would
   *  have nothing to sit next to. */
  readonly icon?: IconKey;
};

/** Chromeless flex-fill layout host — no title, no card frame, no padding,
 *  just a container that sizes to its content and, once the ancestor chain
 *  is height-constrained, shrinks so one scrolling child can scroll
 *  internally instead of the page growing. Web:
 *  `<div className="flex min-h-0 flex-col">`. Native: Views are already
 *  flex-column in a bounded viewport, so a native impl may render a bare
 *  Fragment. Used as the terminal link in `RenderEdit`'s `fillHeight` chain
 *  (`RelatedListSection`'s `hideTitle` branch) and as the app layer's only
 *  class-carrying layout wrapper, since it must not render DOM tags itself. */
export type FillContainerProps = {
  readonly children: ReactNode;
  readonly testId?: string;
  /** Layout extras, merged via cn(). */
  readonly className?: string;
  /** Claims the remaining height of the flex chain (`flex-1`) instead of sizing to its content, so a
   *  footer inside sits at the bottom edge even with few rows. Only when the screen fills the shell height. */
  readonly grow?: boolean;
  /** On unmount the element focused at mount gets the focus back. */
  readonly restoreFocus?: true;
  /** Extra `data-*` attributes on the container. */
  readonly dataAttributes?: DataAttributes;
};

/** Column-based layout. Web uses CSS grid; native implementations use
 *  flex-wrap with percentages or react-native-grid. Direct children can be
 *  wrapped in `GridCell` to control their span.
 *
 *  `columns: "auto"` disables the N-column stretch layout: children retain
 *  their content width and wrap onto new lines (for example, self-sized
 *  metric tiles or an inline label-and-badge row) instead of stretching into
 *  equal-width tracks. `GridCell` span wrapping is meaningless in this mode
 *  and should be skipped. */
export type GridProps = {
  readonly columns: number | "auto";
  readonly children: ReactNode;
  readonly testId?: string;
  /** Rows visible before the grid becomes vertically scrollable. Omitted =
   *  the grid grows with its content and never scrolls. Ignored when
   *  `columns` is "auto". */
  readonly maxRows?: number;
  /** Fields flow left to right in wrapping rows sized by `GridCell.width`
   *  instead of equal-width tracks (screen forms and drawers). */
  readonly flow?: boolean;
  /** One full-width row per child, separated by hairlines — the field rows of
   *  a `settings-list` section. Wins over `columns`/`flow`. */
  readonly list?: boolean;
  /** Id of the element naming this grid (a Field label). Turns the grid into
   *  a `role="group"` so a Field whose control is a set of inputs (checkbox
   *  group) still gives screen readers a group name. */
  readonly ariaLabelledBy?: string;
  /** With `columns: "auto"`: the small gap of a chip row instead of the tile gap. */
  readonly tight?: boolean;
  /** Read-only label/value facts: a true `columns`-wide grid with a tight gap, at most 2 columns below `sm`. Wins over `flow`. */
  readonly facts?: boolean;
  /** Legend rows as flat child pairs (term, explanation): the first column is as wide as its widest
   *  term and never wraps, the second takes the rest, with a fixed gap between them. Wins over `columns`/`flow`. */
  readonly legend?: boolean;
  /** With `legend`: the term column is a fixed 13rem (12rem plus gap) in every grid (sentences start at one x across
   *  cards) and the rows are separated by hairlines. */
  readonly ruled?: boolean;
};

/** Semantic text. Variants map to standard typography roles: `body` is the default, `small` for secondary
 *  labels, `code` for inline monospace (entityId, screen-id), `required-mark` for the asterisk after labels,
 *  `muted` for dimmed body text (text-sm muted-foreground). Custom impls map these to their own type scale. */
export type TextProps = {
  readonly variant?: "body" | "small" | "code" | "required-mark" | "muted" | "error";
  /** Pure ornament (e.g. a separator glyph): hidden from assistive tech. */
  readonly decorative?: boolean;
  /** A value the viewer may not see: drawn muted with a lock icon before it. */
  readonly concealed?: boolean;
  /** Phone wording: `children` show from `sm` up, this text below it. */
  readonly narrow?: string;
  /** Screen readers announce the text when it appears or changes (web: `role="status"`). */
  readonly announce?: boolean;
  readonly children: ReactNode;
  readonly testId?: string;
};

/** Heading with three roles: `page` is a page title (web: h1), `section`
 *  is a group subheading (web: h2 with uppercase and muted styling) and `group`
 *  is a plain 16px semibold sub-title (web: h2, normal case). Native
 *  implementations map these to `<Text>` with the corresponding font weight
 *  and size. */
export type HeadingProps = {
  readonly variant?: "page" | "section" | "group" | "caption";
  readonly children: ReactNode;
  readonly testId?: string;
};

/** Modal dialog for confirmations or compact sub-forms. The web renderer
 *  uses Radix Dialog with focus trapping, Escape-to-close, and overlay-click
 *  handling; native implementations may use a native modal. Apps control it
 *  through external state (`open` + `onOpenChange`); confirmation runs through
 *  `onConfirm`, while cancellation closes it via `onOpenChange(false)`.
 *
 *  Variant `danger` visually marks destructive confirmations with a red
 *  confirm-button class; `default` is for neutral dialogs. */
export type DialogProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** Optional description, typically a sentence explaining the consequence
   *  ("This action cannot be undone."). */
  readonly description?: string;
  /** Confirm-button label. Defaults to the i18n value
   *  (`kumiko.dialog.confirm`). */
  readonly confirmLabel?: string;
  /** Cancel-Button-Label. Default `kumiko.dialog.cancel`. */
  readonly cancelLabel?: string;
  /** Leaves out the cancel button, for an information dialog whose only button closes it. */
  readonly hideCancel?: boolean;
  /** `default` = Confirm primary, `danger` = Confirm danger. */
  readonly variant?: "default" | "danger";
  /** Which button takes focus on open. Default: Confirm for a bare dialog
   *  (Cancel when `variant` is `danger`), the browser/Radix default when
   *  `children` are present. `"cancel"` for
   *  dialogs where the safe choice must be the one Enter triggers. */
  readonly initialFocus?: "confirm" | "cancel";
  /** Called when the user confirms. Async functions are supported; the dialog
   *  automatically sets a loading state and then calls `onOpenChange(false)`. */
  readonly onConfirm: () => void | Promise<void>;
  /** Disables the confirm button while the dialog's own `children` are incomplete. */
  readonly confirmDisabled?: boolean;
  /** Shows an input labelled "Type {value} to confirm"; the confirm button stays disabled until the input equals this text exactly. */
  readonly typeToConfirm?: string;
  /** Optional additional content between the description and buttons, such as
   *  an input when the dialog also collects data. */
  readonly children?: ReactNode;
  readonly testId?: string;
};

/** Bare content shell for hosting an existing self-contained form/widget
 *  (own submit/cancel buttons) inside a modal overlay — unlike `Dialog`,
 *  it renders no footer buttons of its own. Web renders the same
 *  focus-trapped Radix overlay as `Dialog`, just without the button row. */
export type ModalProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Screen-reader-only accessible title (required by the underlying
   *  dialog primitive) — not shown visually since the hosted content
   *  is expected to render its own heading. */
  readonly title: string;
  readonly children: ReactNode;
  readonly testId?: string;
  /** "wide" suits content with lists beside actions; web caps it at the viewport. */
  readonly size?: "default" | "wide";
};

export type LightboxImage = { readonly src: string; readonly alt: string };

type LightboxBaseProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly testId?: string;
  /** Controls for the shown image, e.g. a download button. Rendered in the
   *  top-left corner; with a set the app picks the image from its `index`. */
  readonly actions?: ReactNode;
};

/** Image lightbox — full-size preview on click. Web renders Radix overlay;
 *  trigger (thumbnail) and open state live in the app. Takes either one image
 *  (`src`/`alt`) or a browsable set (`images` + controlled `index`);
 *  navigation wraps around at both ends. */
export type LightboxProps = LightboxBaseProps &
  (
    | { readonly src: string; readonly alt: string }
    | {
        readonly images: readonly LightboxImage[];
        readonly index: number;
        readonly onIndexChange: (index: number) => void;
      }
  );

/** Source-badge for one cascade step (User / Tenant / System / …).
 *  Used inline next to a config value to indicate where it came from.
 *  Requires a LocaleProvider above it (labels run through useTranslation)
 *  — createKumikoApp wires one; standalone consumers must wrap. */
export type ConfigSourceBadgeProps = {
  readonly source: ConfigValueSource;
  /** Scope of the hosting screen. Non-system screens collapse sources
   *  ABOVE their scope (system-row/app-override/computed) into the neutral
   *  default badge — operator internals stay invisible to tenants, same
   *  rule as ConfigCascadeView's toDisplayLevels. */
  readonly screenScope?: ConfigScope;
};

/** Cascade view for a config-edit field: one origin line ("Set for this
 *  tenant", "Uses the default", …), a reset action for an own value, and a
 *  disclosure listing every level. Owns its disclosure state. */
export type ConfigCascadeViewProps = {
  readonly cascade: ConfigCascade;
  readonly screenScope: ConfigScope;
  readonly onReset?: (key: string, scope: ConfigScope) => void;
  readonly qualifiedKey?: string;
  /** The key declares `required: true` — a missing value reads "Not set. Required.". */
  readonly required?: boolean;
  /** Display form of a level value (e.g. a select's label instead of its raw
   *  value). Absent = the raw value; a missing value keeps the no-value text. */
  readonly renderValue?: (value: string | number | boolean) => ReactNode;
  /** Origin shown as an info icon with a tooltip instead of text lines; the level disclosure is dropped. */
  readonly compact?: boolean;
};

/** Card slots are named content regions, all optional. Adding slots is
 *  additive, so consumers do not need migration. `header` is an escape hatch:
 *  a raw node replaces the default header (`title`/`subtitle`/`headerActions`)
 *  when the convenience slots are insufficient. */
export type CardSlots = {
  readonly header?: ReactNode;
  readonly title?: ReactNode;
  readonly subtitle?: ReactNode;
  /** Free-form block content in its own full-width row below the
   *  title/subtitle/`headerActions` row, within the same header block — for a
   *  host-supplied header (projectionDetail `slots.header`). */
  readonly headerContent?: ReactNode;
  /** Right-aligned header slot, for example a range switcher, filter, or badge. */
  readonly headerActions?: ReactNode;
  /** Footer content, separated by a top border; aligned to the right by default. */
  readonly footer?: ReactNode;
};

export type { CardOptions };

/** Generic card chrome (border/background/radius/shadow plus
 *  header/body/footer) as a primitive, providing one implementation for all
 *  card surfaces. It is slot- and option-based so the contract can evolve
 *  additively. */
export type CardProps = {
  readonly slots?: CardSlots;
  readonly options?: CardOptions;
  /** Body content in the normal case; header and footer are supplied through
   *  `slots`. */
  readonly children?: ReactNode;
  readonly className?: string;
  readonly testId?: string;
  readonly dataAttributes?: DataAttributes;
};

/** Determinate progress bar (e.g. wizard step progress). `value` is a
 *  0..1 fraction, not a percentage — implementations scale for display.
 *  `tone` controls the fill color; omitted defaults to "default" (backward
 *  compatible with callers predating this field). */
export type ProgressTone = "default" | "success" | "warn" | "danger";

export type ProgressProps = {
  readonly value: number;
  readonly tone?: ProgressTone;
  readonly ariaLabel?: string;
  readonly testId?: string;
};

/** Wizard step overview — numbered chips, one per step label, with the
 *  active step highlighted. With `onStepSelect`, completed steps become
 *  buttons (every non-current step with `selectableSteps: "all"`); the caller
 *  owns the validation gate for forward jumps. Implementations render a
 *  narrow-viewport fallback showing `compactLabel` instead (caller
 *  supplies it pre-translated, e.g. "Step 2 of 5 · Industry"). With
 *  `onStepSelect` and `selectableSteps: "all"` that fallback is a dropdown
 *  listing all steps so narrow viewports can jump too — which of
 *  the two is visible is a responsive layout choice owned by the
 *  implementation, not this contract. */
export type StepBarProps = {
  readonly steps: readonly string[];
  readonly currentIndex: number;
  readonly compactLabel: string;
  readonly onStepSelect?: (index: number) => void;
  /** Explicit done state per step index. Absent: a step is done when its
   *  index is below `currentIndex`. The current step is never done. */
  readonly doneSteps?: readonly boolean[];
  /** "done" (default): only done steps are jump targets. "all": every
   *  non-current step is, when `onStepSelect` is set; the compact label then
   *  becomes a step picker. */
  readonly selectableSteps?: "done" | "all";
  /** "label" (default) swaps the step row for `compactLabel` on narrow
   *  viewports; "steps" keeps the row there too — for short wizards whose
   *  labels fit a phone and whose done steps must stay tappable. */
  readonly narrowLayout?: "label" | "steps";
  /** "vertical" renders a step rail (from `lg`, with `compactLabel` as the
   *  single line below it); "stacked": plain stage list at every width. Default "horizontal". */
  readonly orientation?: "horizontal" | "vertical" | "stacked";
  /** Vertical only: rail heading ("Step 4 of 6") and optional description. */
  readonly heading?: string;
  readonly description?: string;
  /** Vertical and stacked only: line under each step label, same order as `steps`. */
  readonly subtitles?: readonly (string | undefined)[];
  /** Vertical only: box under the rail announcing the next step. */
  readonly upNext?: {
    readonly heading: string;
    readonly title: string;
    readonly subtitle?: string;
  };
  readonly testId?: string;
  readonly compactTestId?: string;
};

/** Wraps a single wizard step so it stays mounted but inert while off-
 *  screen — `hidden` visually hides it, and implementations that have a
 *  native constraint-validation concept (web: `<fieldset disabled>`, spec-
 *  guaranteed to also bar descendants from participating) must bar it too,
 *  or a `type="submit"` step-advance button triggers the browser's
 *  full-form check against fields on unvisited, unfocusable steps.
 *  Implementations without that concept can gate
 *  on `hidden` alone. */
export type WizardStepGroupProps = {
  readonly hidden: boolean;
  /** Pads the step content (tab panels sit full-bleed under the tab strip). */
  readonly inset?: boolean;
  readonly children: ReactNode;
};

/** Tab strip for a projectionDetail `layout.mode: "tabs"`. Renders only the
 *  strip, not the content — the caller mounts the active section separately.
 *  Keyboard/ARIA (role=tablist/tab, arrow-key navigation) is the
 *  implementation's job. */
export type TabsProps = {
  readonly items: readonly {
    readonly id: string;
    readonly label: string;
    /** Shown dimmed after the label (e.g. an open-items count). Omit for
     *  tabs without a counter. */
    readonly count?: number;
    /** Rendered before the label. */
    readonly icon?: ReactNode;
    /** Small muted text after the label, e.g. "4 Seiten". */
    readonly detail?: string;
    /** Short text mark drawn as a pill after the label and count (e.g. "New"). */
    readonly badge?: string;
  }[];
  readonly activeId: string;
  readonly onSelect: (id: string) => void;
  /** "pill" (default) = count badge, 44px strip. "plain" = count as plain muted number, 40px strip
   *  flush with its content (tabs that switch a reader). "filter" = the plain look inset by 6px with
   *  no gap between tabs (the filter strip of a list pane). */
  readonly appearance?: "pill" | "plain" | "filter";
  readonly testId?: string;
};

export {
  type StatusBadgeOptionTone,
  type StatusTone,
  statusToneForOption,
  statusToneForOptionTone,
  statusToneForValue,
} from "./status-tone.ts";

/** Page title area rendered by the app shell's header instead of inside the
 *  screen: `title` replaces the last breadcrumb, `status` sits right after it,
 *  `actions` at the right edge. Renders nothing itself; without a shell slot
 *  (see `usePageHeaderSlotAvailable`) callers keep their previous placement. */
export type PageHeaderProps = {
  readonly title?: string;
  /** Name of the loaded record; shown as an extra breadcrumb before the last one. */
  readonly recordTitle?: string;
  /** Short record title for the phone top bar; wins over `recordTitle` there. */
  readonly narrowRecordTitle?: string;
  readonly status?: ReactNode;
  /** Page help trigger, shown at the end of the shell header actions. */
  readonly help?: ReactNode;
  readonly actions?: ReactNode;
  /** Screen renders its own h1: the shell header shows only the parent crumb, as text. */
  readonly bodyTitle?: boolean;
  /** Land in the shell header's overflow menu at phone width. */
  readonly overflowItems?: readonly ActionMenuItemSpec[];
  /** Hide the shell header's breadcrumb while mounted (a locked screen's fallback). */
  readonly hideBreadcrumb?: boolean;
  /** Label the breadcrumb with this screen (route id) instead of the routed one; wins over `hideBreadcrumb`. */
  readonly breadcrumbScreenId?: string;
};

export type ActionOverflowMenuProps = {
  readonly items: readonly ActionMenuItemSpec[];
  /** aria-label for the three-dots trigger. */
  readonly label: string;
  /** Renders a labelled button (plus icon, text, chevron) instead of the three-dots icon. */
  readonly triggerLabel?: string;
  readonly testId?: string;
};

import type {
  CopyButtonProps,
  EmptyStateProps,
  GridCellProps,
  PromoPanelProps,
  SecretRevealProps,
  ShareButtonProps,
  StickyActionBarProps,
} from "./primitives-share-types.ts";

export type {
  CopyButtonProps,
  EmptyStateIcon,
  EmptyStateProps,
  FieldCellWidth,
  GridCellProps,
  PromoPanelAction,
  PromoPanelProps,
  SecretRevealProps,
  SecretRevealValue,
  ShareButtonProps,
  StickyActionBarProps,
} from "./primitives-share-types.ts";

// ---- Core-Registry (Kumiko-eigene Primitives) ----

export type CorePrimitives = {
  readonly Button: ComponentType<ButtonProps>;
  readonly Banner: ComponentType<BannerProps>;
  readonly Field: ComponentType<FieldProps>;
  readonly Input: ComponentType<InputProps>;
  readonly DataTable: ComponentType<DataTableProps>;
  readonly EmbeddedListInput: ComponentType<EmbeddedListInputProps>;
  readonly Form: ComponentType<FormProps>;
  readonly Section: ComponentType<SectionProps>;
  readonly Card: ComponentType<CardProps>;
  readonly Grid: ComponentType<GridProps>;
  readonly GridCell: ComponentType<GridCellProps>;
  readonly Text: ComponentType<TextProps>;
  readonly Heading: ComponentType<HeadingProps>;
  readonly Dialog: ComponentType<DialogProps>;
  readonly Modal: ComponentType<ModalProps>;
  readonly Drawer: ComponentType<DrawerProps>;
  readonly Lightbox: ComponentType<LightboxProps>;
  readonly ConfigSourceBadge: ComponentType<ConfigSourceBadgeProps>;
  readonly ConfigCascadeView: ComponentType<ConfigCascadeViewProps>;
  readonly Link: ComponentType<LinkProps>;
  readonly Progress: ComponentType<ProgressProps>;
  readonly StepBar: ComponentType<StepBarProps>;
  readonly WizardStepGroup: ComponentType<WizardStepGroupProps>;
  readonly Tabs: ComponentType<TabsProps>;
  readonly StatusBadge: ComponentType<StatusBadgeProps>;
  readonly Metric: ComponentType<MetricProps>;
  readonly JsonView: ComponentType<JsonViewProps>;
  readonly FileValueList: ComponentType<FileValueListProps>;
  readonly KeyValueList: ComponentType<KeyValueListProps>;
  readonly FillContainer: ComponentType<FillContainerProps>;
  readonly PageHeader: ComponentType<PageHeaderProps>;
  readonly MetricBand: ComponentType<MetricBandProps>;
  readonly RecordBreadcrumb: ComponentType<RecordBreadcrumbProps>;
  readonly RecordSummary: ComponentType<RecordSummaryProps>;
  readonly PhotoGrid: ComponentType<PhotoGridProps>;
  readonly StepList: ComponentType<StepListProps>;
  /** Optional: a platform without a chart implementation renders no chart sections. */
  readonly Chart?: ComponentType<ChartProps>;
  readonly RecordSteps: ComponentType<RecordStepsProps>;
  /** Optional: without it the app layer draws the box as stacked text. */
  readonly RecordNextStep?: ComponentType<RecordNextStepProps>;
  /** Optional: without it history entries are stacked text. */
  readonly HistoryList?: ComponentType<HistoryListProps>;
  /** Optional: without it `collapsed` sections stand open. */
  readonly Disclosure?: ComponentType<DisclosureProps>;
  readonly ActionOverflowMenu: ComponentType<ActionOverflowMenuProps>;
  readonly SecretReveal: ComponentType<SecretRevealProps>;
  readonly StickyActionBar: ComponentType<StickyActionBarProps>;
  readonly CopyButton: ComponentType<CopyButtonProps>;
  readonly ShareButton: ComponentType<ShareButtonProps>;
  readonly PromoPanel: ComponentType<PromoPanelProps>;
  readonly EmptyState: ComponentType<EmptyStateProps>;
};

/** Extension point for app-owned primitives. Developers extend this
 *  interface through TypeScript module augmentation:
 *
 *    declare module "@cosmicdrift/kumiko-renderer" {
 *      interface AppPrimitives {
 *        Chip: ComponentType<ChipProps>;
 *        Accordion: ComponentType<AccordionProps>;
 *      }
 *    }
 *
 *  After augmentation, the keys appear in `PrimitivesRegistry`,
 *  `createKumikoApp({ primitives: { Chip, Accordion } })`, and
 *  `usePrimitives().Chip` with TypeScript support. Kumiko's own components
 *  use only `CorePrimitives`; app primitives are exclusively for developer
 *  code such as custom screens, shells, and app-owned components. */
// biome-ignore lint/suspicious/noEmptyInterface: extension point for module augmentation
export interface AppPrimitives {}

export type PrimitivesRegistry = CorePrimitives & AppPrimitives;

// ---- Context + Provider + Hook ----

const PrimitivesContext = createContext<PrimitivesRegistry | undefined>(undefined);

export type PrimitivesProviderProps = {
  readonly children: ReactNode;
  readonly value: PrimitivesRegistry;
};

export function PrimitivesProvider({ children, value }: PrimitivesProviderProps): ReactNode {
  return <PrimitivesContext.Provider value={value}>{children}</PrimitivesContext.Provider>;
}

/** Like `usePrimitives`, but `undefined` outside a provider — for components that also render standalone. */
export function useOptionalPrimitives(): PrimitivesRegistry | undefined {
  return useContext(PrimitivesContext);
}

export function usePrimitives(): PrimitivesRegistry {
  const registry = useContext(PrimitivesContext);
  if (registry === undefined) {
    throw new Error(
      "usePrimitives: no <PrimitivesProvider> mounted. Wrap your app in one (createKumikoApp does this for you with defaultPrimitives from @cosmicdrift/kumiko-renderer/web).",
    );
  }
  return registry;
}
export type { LinkProps } from "./primitives-link-types.ts";
