import type {
  ActionFormFillOnChange,
  ActionFormFooterAction,
  ActionFormMailto,
  EntityDefinition,
  EntityEditScreenDefinition,
  FormDerivationScreen,
  IconKey,
  RowAction,
  RowActionDisplay,
  RowActionDrawer,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type * as z from "zod";
import type {
  DispatcherError,
  FormSnapshot,
  FormValues,
  SubmitResult,
  Translate,
} from "../headless/index.ts";

export type RenderEditProps<TValues extends FormValues, TCtx = unknown> = {
  readonly screen: EntityEditScreenDefinition;
  /** Screen id used for the `screen:<id>.title`/`.subtitle` lookups and as the
   *  title fallback, when `screen.id` is synthetic (e.g. a secretMint confirm
   *  form keeps its own id for the draft key). Defaults to `screen.id`. */
  readonly i18nScreenId?: string;
  readonly entity: EntityDefinition;
  readonly featureName: string;
  readonly initial: TValues;
  /** Real entity id for extension-section mounts (set-value UI). Mount AND
   *  persistExtensions resolve it via `resolveExtensionEntityId(entityIdProp,
   *  vm.id)` — the same value, so the section doesn't mount editable against
   *  one id while persist writes against another (or none at all).
   *  Omitting (undefined) = fallback to `vm.id` (= values["id"]), which the
   *  update form carries for the existing row. Explicit `null` = "no entity"
   *  (create mode / no extension persistence). */
  readonly entityId?: string | null;
  /** Already-persisted extension values (e.g. `record.customFields`) for
   *  extension-section mounts. Lets the section display its current stock
   *  during edit. Only the update body provides this. */
  readonly extensionInitialValues?: Readonly<Record<string, unknown>>;
  /** Standard single-write submit path. Ignored when `customSubmit` is set
   *  (configEdit screens dispatch multiple writes per submit, where a single
   *  writeCommand makes no sense). */
  readonly writeCommand?: string;
  /** Override for the submit pipeline. When set, runs controller.validate()
   *  and then customSubmit(snapshot) instead of controller.submit(). On
   *  success the form state rebases so that isUnchanged/isDirty become false
   *  again — without that, save button and banner stay stale. */
  readonly customSubmit?: (snapshot: FormSnapshot<TValues>) => Promise<SubmitResult<unknown>>;
  readonly translate?: Translate;
  readonly ctx?: TCtx;
  readonly schema?: z.ZodType;
  /** `values` are the form values at the moment the submit succeeded. */
  readonly onSubmit?: (result: SubmitResult<unknown>, values: TValues) => void;
  readonly payloadMode?: "values" | "changes";
  readonly buildPayload?: (snapshot: FormSnapshot<TValues>, shapedValues: unknown) => unknown;
  /** Prefix to strip from server validation issue paths before mapping them
   *  onto form fields — see SubmitConfig.serverFieldPathPrefix. Only needed
   *  when buildPayload nests the form values under a key. */
  readonly serverFieldPathPrefix?: string;
  /** Returning the rejected write's error shows it in the form-error banner;
   *  returning nothing means the delete went through. */
  // biome-ignore lint/suspicious/noConfusingVoidType: existing `() => void` callbacks must stay assignable
  readonly onDelete?: () => Promise<DispatcherError | void> | DispatcherError | void;
  readonly onCancel?: () => void;
  /** Reloads the host record. A host that also re-seeds embedded related lists (bumps `refreshToken`) resolves `true`, so a row write does not make the list query again. With `adoptServerChanges` it may resolve `"failed"` when no fresh record arrived, which cancels the merge after a version conflict. */
  readonly onReload?: () => unknown;
  /** Bumped by the host after it refetched `initial`. A change (not the mount)
   *  re-seeds a clean form with the new `initial` and makes embedded relatedList
   *  sections refetch, instead of the host remounting the whole form via `key`
   *  (which would drop unsaved input in sibling writeForm sections). */
  readonly refreshToken?: number;
  /** A new `initial` (the host refetched the record someone else saved) is merged into the form
   *  field by field instead of being ignored: untouched fields follow, fields both sides changed
   *  keep the user's value and ask which one counts. The host must not remount the form for it. */
  readonly adoptServerChanges?: boolean;
  /** Fires when the form gains or loses unsaved input (field changes or a
   *  dirty extension section). Lets a host such as a drawer guard closing. */
  readonly onDirtyChange?: (dirty: boolean) => void;
  /** Copy-link action — only set in update mode (create mode
   *  has no entity id yet, hence no permalink). The callback is already fully
   *  bound (URL building + clipboard happen outside, in
   *  `@cosmicdrift/kumiko-renderer/web`'s RoutedScreen — this platform-neutral
   *  package must not touch `navigator`/`window`, see
   *  guard-renderer-boundaries). undefined = no button. */
  readonly onCopyLink?: () => Promise<void> | void;
  /** Header action buttons, rendered before the built-in copy-link/
   *  delete/cancel/save controls. Each callback is already fully
   *  bound (screen-type/nav/dispatcher resolution happens in the caller,
   *  same split as `onCopyLink`) — RenderEdit only wires the button, its
   *  busy state and its confirm dialog. */
  readonly actions?: readonly RenderEditAction[];
  /** Translated note on the left of the form footer (hidden below `sm`). */
  readonly footerHint?: string;
  /** Record actions declared with `placement: "menu"`, resolved like `actions`.
   *  Rendered in the header "…" menu ahead of copy-link/delete; without a
   *  header menu (drawer, card form, shell without a header slot) they fall
   *  back to buttons next to `actions`. */
  readonly menuActions?: readonly RenderEditAction[];
  /** Opens a relatedList section row's drawer-kind action.
   *  RenderEdit has no `schema` to resolve the target actionForm itself —
   *  the caller (ProjectionDetailBody, which does have schema) supplies the
   *  opener and owns the actual Drawer state/rendering. Only projectionDetail
   *  passes this — the boot validator rejects relatedList sections on every
   *  other screen type that shares this layout. */
  readonly onRelatedListDrawerAction?: (
    action: RowActionDrawer,
    initialValues: Readonly<Record<string, unknown>> | undefined,
  ) => void;
  /** i18n key for the submit button. Default: "kumiko.actions.save".
   *  Action forms (tier 2.7d) pass their screen.submitLabel here so that
   *  "Save" can be replaced by domain-specific strings ("Approve" /
   *  "Dispatch" / etc.). */
  readonly submitLabel?: string;
  /** Submit button text that is already translated (e.g. built from the record); shown as is and
   *  wins over `submitLabel`. Why: running a finished text through `translate` again would
   *  re-interpolate `{...}` and could hit an unrelated key. */
  readonly submitLabelText?: string;
  /** Set by submitPrefilled screens: defined shows the submit button even when no field is
   *  editable (all hidden or read-only); `true` also enables it while the form is unchanged. */
  readonly submitWithoutChanges?: boolean;
  /** When the form turns out to have no visible input, it is asked in a dialog instead of a page. */
  readonly confirmInDialog?: {
    readonly onCancel: () => void;
    readonly sentence: string;
    readonly content?: (values: FormValues) => ReactNode;
  };
  /** Visual style of the submit button (actionForm `submitStyle`). Default "primary". */
  readonly submitVariant?: "primary" | "secondary" | "danger";
  /** Extra footer buttons (actionForm `footerActions`): each sets its `patch`
   *  on the form values, then submits through the normal validate + write path. */
  readonly footerActions?: readonly ActionFormFooterAction[];
  readonly fillOnChange?: ActionFormFillOnChange;
  readonly mailto?: ActionFormMailto;
  /** Where a `mailto` form keeps its unsent message across a reload. */
  readonly mailtoDraftKey?: string;
  /** Context box above the drawer form (title + optional subtitle, already resolved). */
  readonly summary?: { readonly title: string; readonly subtitle?: string };
  /** Per-field extra content inline after the label (e.g.
   *  ConfigSourceBadge). Called with the field name, returns a ReactNode or
   *  undefined. */
  readonly labelAppendix?: (fieldName: string) => ReactNode | undefined;
  /** Per-field extra content below the input (e.g. ConfigCascadeView).
   *  Called with the field name, returns a ReactNode or undefined. */
  readonly fieldAppendix?: (fieldName: string) => ReactNode | undefined;
  /** Placement of every `fieldAppendix` relative to its control. Default
   *  above-control; below-control keeps the inputs of neighbouring fields
   *  on one line when an appendix expands. */
  readonly fieldAppendixPlacement?: "above-control" | "below-control";
  /** `false` drops the prefix icon of every field, derived ones included. */
  readonly fieldIcons?: false;
  /** Per-field help text rendered under the label (translated by the caller). */
  readonly fieldDescription?: (
    fieldName: string,
    values: Readonly<Record<string, unknown>>,
  ) => ReactNode | undefined;
  /** Extra full-width row drawn right after a field's cell (configEdit actions). `dirty` is true
   *  while the form has unsaved changes. Called with the field name, returns a ReactNode or
   *  undefined. */
  readonly rowAfterField?: (
    fieldName: string,
    state: { readonly dirty: boolean },
  ) => ReactNode | undefined;
  /** Edit-mode "changed" markers also for screens without an entity id
   *  (configEdit loads its values from a query, not a record). */
  readonly markChangedFields?: boolean;
  /** Controlled mode: fires on every values-snapshot change
   *  (typing, `patch(...)` from outside) with the current values. `changes`
   *  is the delta against the initial values — same semantics as
   *  `payloadMode: "changes"` — so a caller never overwrites unseen fields.
   *  `valid` is a pure dry-run parse against `schema` (not a
   *  `controller.validate()` call) that ignores issues on hidden fields and
   *  outside the `fields` scope, like submit() does, so it does not paint field errors into
   *  the UI and can diverge from the currently rendered `snapshot.errors` —
   *  covers the required fields of the screen plus `schema`. A caller that patches a fresh object
   *  reference on every call must not do so unconditionally: `setValues` is
   *  a no-op when the merged value is reference-equal to the current one,
   *  so only a converging patch settles instead of looping. Without this
   *  prop, existing behavior is unchanged. `onControlsReady` is guaranteed
   *  to have already fired by the time the mount-time `onChange` call
   *  happens, so a caller patching dependent fields from inside `onChange`
   *  never has to guard against `controls` being undefined. */
  readonly onChange?: (state: RenderEditChangeState<TValues>) => void;
  /** Controlled mode: called once after mount, hands the
   *  caller `patch`/`validate`/`getValues` bound to this RenderEdit
   *  instance — addressable from outside without a remount. `patch` merges
   *  only the given keys (existing `controller.setValues` semantics),
   *  values on unmentioned fields stay untouched. `validate` runs without a
   *  write and reports field issues via `snapshot.errors` on the field
   *  itself rather than as a summary banner. Without this prop, existing
   *  behavior is unchanged. */
  readonly onControlsReady?: (controls: RenderEditControls<TValues>) => void;
  /** Renders only these fields (by `field` name from the layout) — section
   *  order, title, and visibility still come from the layout, so the caller
   *  doesn't duplicate its shape. A section with no fields left after
   *  filtering is dropped entirely (not rendered empty). Submit validation
   *  is scoped to the actually-rendered fields the same way — a required
   *  field outside this list doesn't block submit. Omitting this prop keeps
   *  unchanged behavior. Read once at mount for `controller.submit()`'s
   *  validation scope (the underlying `useForm` controller is mount-lived);
   *  rendering and `controls.validate()` do stay reactive to later changes. */
  readonly fields?: readonly string[];
  /** Locked state: every rendered field and the submit button
   *  go visibly inactive, no write possible. For cases where input becomes
   *  moot — e.g. Solon's editor pointing at an existing record instead of
   *  creating a new one. Extension sections are out of scope: RenderEdit has
   *  no way to force-disable an arbitrary registered component. Omitting
   *  this prop keeps unchanged behavior.
   *
   *  Screen-driven read-only is `viewMode`, not this flag. */
  readonly disabled?: boolean;
  /** Read-only view of an existing record (`EntityEditScreenDefinition.readOnly`):
   *  every field is disabled, no submit, discard or dirty footer, and the title
   *  resolves `screen:<id>.view.title` first. The host omits `onDelete`; record
   *  actions and cancel stay. UI only: server-side protection is the access
   *  rules and write handlers. */
  readonly viewMode?: boolean;
  /** Renders the fields without RenderEdit's own action bar (save, cancel,
   *  delete, copy-link). For hosts that put those controls into their own
   *  chrome — a drawer footer, a wizard shell — and drive the write through
   *  `onControlsReady`'s `submit`. Omitting this prop keeps unchanged
   *  behavior. */
  readonly hideActions?: boolean;
  /** "form" (default) — every field renders as its Input widget, disabled
   *  when `field.readOnly`, unchanged behavior. "text" renders a
   *  `field.readOnly` field as plain text instead of a disabled Input
   *  (ProjectionDetailBody's read view) — editable fields are
   *  unaffected either way, so this only changes forms that already have
   *  readOnly fields. */
  readonly valueDisplay?: "form" | "text";
  /** Suppresses every section's own title (fields-section header, relatedList
   *  Section title) AND the form's own top-level title/subtitle — for a host
   *  that already renders that label itself elsewhere (e.g. a tab strip
   *  whose label duplicates it, or a page-level header above RenderEdit).
   *  Without this, the form's title (`screen:<id>.title` / `screen.id`)
   *  renders unconditionally regardless of section-level suppression — a
   *  host relying on this prop to fully own the heading otherwise sees a
   *  redundant title above its content. Omitting this prop keeps unchanged
   *  behavior. */
  readonly hideSectionTitles?: boolean;
  /** Id of the active tab of a tabbed projectionDetail; handed to the `afterForm` slot. */
  readonly activeTabId?: string;
  /** Record-view look of a projectionDetail; each key is opt-in. */
  readonly recordSections?: {
    /** Section titles render as small uppercase labels without separators. */
    readonly labelTitles?: true;
    /** The first section's title is the tab label right above it and is left out. */
    readonly omitFirstTitle?: true;
    /** `false` leaves out the "On this page" navigation. */
    readonly pageNavigation?: false;
    /** Fields sections and the photo-grid relatedList sit side by side from `lg` up. */
    readonly photosBeside?: true;
    /** Every section is a framed card with its title in the card header; `width: "half"` sections pair up from `lg`. */
    readonly cards?: true;
  };
  /** Screen body fills the shell height: the form gets `fillHeight` and
   *  `stickyActions` (sections scroll, footer pinned). Set by KumikoScreen for
   *  screens with `fillHeight !== false`; dialogs and other embedded hosts
   *  omit it and keep document-flow height. */
  readonly fillScreenHeight?: boolean;
  /** Rendered first inside the form, above the sections, in the same column and
   *  rhythm — for content that belongs to the form but is no field (e.g. the
   *  secret a confirm step refers to). */
  readonly leadContent?: ReactNode;
  /** Rendered before the sections, right after `leadContent`, with the live form values. Why: `leadContent` is static and gets no values; `afterSection` fails for a section whose fields are all hidden. */
  readonly aboveSections?: (values: Readonly<Record<string, unknown>>) => ReactNode;
  /** Card beside the form from `xl` up (below it on narrower screens), drawn from the live form values. Rendered above `screen.slots.sidebar` when both are set. */
  readonly sidebarContent?: (values: Readonly<Record<string, unknown>>) => ReactNode;
  /** Rendered after the sections, above the form actions, with the live form values. */
  readonly belowSections?: (values: Readonly<Record<string, unknown>>) => ReactNode;
  /** Rendered at the end of the fields section with this id, with the live form values. */
  readonly afterSection?: (
    sectionId: string,
    values: Readonly<Record<string, unknown>>,
  ) => ReactNode;
  /** Blocks submit (button and Enter) while fields stay editable — unlike
   *  `disabled`, which locks the whole form. For a gate the host owns, e.g.
   *  an acknowledgement checkbox in `leadContent`. */
  readonly submitBlocked?: boolean;
  /** Shown as the submit button's tooltip while `submitBlocked` holds. */
  readonly submitBlockedReason?: string;
  /** actionForm `derive`: derived fields are recomputed into the form state on every
   *  change and render read-only. */
  readonly formDerivation?: FormDerivationScreen;
  /** QN of the actionForm screen this form renders; its file fields upload as pending for that
   *  screen. Unset for entityEdit and for secretMint/confirm forms, which take no uploads. */
  readonly actionFormScreenQn?: string;
  /** Pre-fills an empty optionsQuery select with the query's default row. A configEdit form leaves it off: a never-set key stays inherited and must not be written as an override. */
  readonly seedQueryOptionDefaults?: boolean;
  /** Show the unsaved-changes footer (count, Discard, "Save changes") even
   *  without an entity id or a screen-height form — for hosts that edit an
   *  existing server-side record through `customSubmit` (configEdit, also when
   *  embedded as a dashboard panel). */
  readonly dirtyFooter?: boolean;
  /** Validate the edited field right after each change instead of only on
   *  submit, so a bounds violation shows at the field as soon as it is typed. */
  readonly validateOnChange?: boolean;
  /** Keeps Save disabled while any field shows a validation error (configEdit). */
  readonly disableSubmitOnFieldErrors?: boolean;
  /** Extra content rendered above the card, sharing its left padding and
   *  width — for a host with its own header region (title/metrics/tabs)
   *  that would otherwise render as unpadded siblings before RenderEdit.
   *  Omitting this prop keeps unchanged behavior. */
  readonly headerRegion?: ReactNode | ((headerSlot: ReactNode | undefined) => ReactNode);
  /** resolves an `EditFieldsSection`/`EditExtensionSection`/
   *  `EditRelatedListSection`/`EditWriteFormSection`'s own `actions` into
   *  already-bound buttons, rendered in that section's title row — same
   *  split as `onCopyLink`/header `actions`: RenderEdit has no dispatcher/nav
   *  context of its own, so the caller (which does) resolves each RowAction
   *  against the record being edited. Returns `undefined`/`[]` to render no
   *  actions for that section. */
  readonly buildSectionActions?: (
    actions: readonly RowAction[],
    options?: { readonly declaredIconsOnly?: boolean },
  ) => readonly RenderEditAction[] | undefined;
};

export type RenderEditAction = {
  readonly id: string;
  readonly label: string;
  readonly onPress: () => void | Promise<void>;
  readonly style?: "primary" | "secondary" | "danger";
  /** `"link"` draws the action as a text link; `style: "danger"` keeps its colour. */
  readonly display?: RowActionDisplay;
  readonly confirm?: string;
  readonly confirmLabel?: string;
  /** Heading of the confirm dialog; defaults to `label`. */
  readonly confirmTitle?: string;
  /** Overrides the default "danger implies a confirm dialog" rule. Schema-driven
   *  navigate/drawer actions set it to false: the colour marks the action as
   *  destructive, but the target form is the confirmation. */
  readonly confirmRequired?: boolean;
  /** Resolved icon (author `RowAction.icon` or the id-derived default) —
   *  drives both the icon-left-of-text render and the icon-only collapse
   *  rule (see `shouldRenderActionsIconOnly`). */
  readonly icon?: IconKey;
  /** "start" sets the button apart on the left of the form footer. */
  readonly align?: "start";
  /** Shown but not clickable. */
  readonly disabled?: true;
  /** Translated reason shown as tooltip while the action is `disabled`. */
  readonly disabledReason?: string;
  /** The text the user has to type into the confirm dialog before it can be confirmed. */
  readonly typeToConfirm?: string;
  /** Stays a visible button in the pinned footer below `sm` instead of folding into the "…" menu. */
  readonly pinnedOnPhone?: true;
};

export type RenderEditChangeState<TValues extends FormValues> = {
  readonly values: TValues;
  readonly changes: Partial<TValues>;
  readonly dirty: boolean;
  readonly valid: boolean;
  readonly submitting: boolean;
};

export type RenderEditControls<TValues extends FormValues> = {
  readonly patch: (partial: Partial<TValues>) => void;
  readonly validate: () => boolean;
  readonly getValues: () => TValues;
  /** Runs the same pipeline the built-in save button runs: validation,
   *  `customSubmit`/`writeCommand`, extension-section persistence, draft
   *  discard, state rebase. Unlike the button it carries no unchanged-form
   *  guard — a host showing a pre-filled proposal must be able to accept it
   *  untouched. */
  readonly submit: () => Promise<void>;
  /** Wizard only (no-op elsewhere): validates the current step and advances,
   *  like the built-in Next button. A `hideActions` host steps with this. */
  readonly next: () => void;
  /** Wizard only (no-op elsewhere): goes back one step without validating. */
  readonly back: () => void;
  /** Shows the failure of a write the host ran outside `submit` the way a failed save shows:
   *  field issues at their fields, anything else in the form's error banner. */
  readonly showSubmitError: (error: DispatcherError) => void;
};
