import type { FieldIconKey } from "./field-icon.ts";
import type { FieldCondition, FieldDefinition, SelectOptionTone } from "./fields.ts";
import type { AccessRule, AgentScreenHints } from "./handlers.ts";
import type { IconKey } from "./nav-icon.ts";
import type { FieldRenderer, PlatformComponent, ScreenNavSugar, ScreenSlots } from "./screen.ts";
import type { ActionFormRedirect, ActionFormSuccessFact } from "./screen-action-form.ts";
import type { DashboardChartSpec, ScreenVisibility } from "./screen-dashboard.ts";
import type {
  ListColumnSpec,
  ListRowAction,
  ListSortSpec,
  RelatedListToolbarAction,
  RowAction,
  RowActionMode,
  RowFieldExtractor,
} from "./screen-entity-list.ts";
import type { ScreenFallback } from "./screen-fallback.ts";
import type { ListBulkAction } from "./screen-list-bulk.ts";
import type { ListTableGrouping, ListTableOptions } from "./screen-list-table.ts";
import type { ListFacetSpec } from "./screen-projection.ts";

// --- entityEdit ---

// camelCase `readOnly` instead of the spec's lowercase `readonly`: TS's
// `readonly` modifier on the same line would make the declaration read
// `readonly readonly?: FieldCondition`, which is legal but a real lese-knick.
// Mirrors React's `readOnly` prop so the ergonomic cost of the divergence
// from ui-architecture.md is minimal.
export type EditFieldSpec =
  | string
  | {
      readonly field: string;
      readonly span?: number;
      readonly visible?: FieldCondition;
      readonly readOnly?: FieldCondition;
      readonly required?: FieldCondition;
      readonly renderer?: FieldRenderer;
      /** `false` keeps the field out of the submitted payload — for values
       *  that are shown or prefilled for display only (a label, a counter)
       *  and that the write handler's schema does not accept. Validation and
       *  rendering are unchanged. */
      readonly submit?: false;
      /** Prefix icon on the input — closed FieldIconKey vocabulary into
       *  the FIELD_ICONS registry (renderer/web), analogous to
       *  `ScreenNavSugar.icon` / NavIconKey. Only takes effect for
       *  single-line `type: "text"` and `"number"` — a `text` field with
       *  `multiline` routes to a textarea (no icon slot), and other input
       *  kinds (select, combobox, date, …) silently ignore the key. */
      readonly icon?: FieldIconKey;
      /** Input placeholder (i18n key, falls back to the literal). Only for
       *  single-line text, number and textarea inputs; other kinds ignore it. */
      readonly placeholder?: string;
      /** Text for "nothing chosen" on a `select` or `reference` field (i18n key, falls back to the
       *  literal), shown as the value and, on an optional single select, as the row that clears
       *  it. Without it the renderer's own wording applies. Other field types are rejected at boot. */
      readonly emptyLabel?: string;
      /** Static text shown before the input (i18n key, falls back to the
       *  literal), or `{ field }` for the current form value of another field
       *  (a hidden field carrying e.g. a base domain). Only for single-line
       *  text and number inputs; other kinds ignore it. */
      readonly prefix?: FieldAffix;
      /** Same as `prefix`, shown after the input. */
      readonly suffix?: FieldAffix;
      /** Button beside the input that runs a query and writes one scalar of
       *  its result into this field. Also offered on a readOnly field, where
       *  the value can only come from the suggestion. Only for single-line
       *  text and number inputs; other kinds ignore it. */
      readonly fillAction?: FieldFillAction;
      /** Button beside a single-line `text` input that calls a write handler with an empty payload,
       *  writes a string of its result into `targetField` and shows `sentText` under the field
       *  (e.g. "Send code" for a code that arrives by e-mail). */
      readonly codeRequest?: FieldCodeRequest;
      /** `multiSelect` with `display: "checkboxes"` only: option value to i18n key of the text shown
       *  under that option. Every key must be an option of the field. */
      readonly optionDescriptions?: Readonly<Record<string, string>>;
      /** Helper under a `text` or `longText` input: stackable chips and an optional free
       *  instruction call a query and write its `resultField` into the field. */
      readonly aiAssist?: FieldAiAssist;
      /** `longText` fields only: edits the value with the rich-text editor registered for
       *  "document" (the value is an HTML string) instead of a textarea. Without a registered
       *  editor the textarea shows. With `aiAssist`, the assist text is inserted as paragraphs and `contextFields` naming this field send its plain text. */
      readonly editor?: "document";
      /** Quick-pick chips under a `number`, `decimal`, `bigInt` or `money` input; a chip sets
       *  the field to its value. The values come from another field of the same form that
       *  holds an array of numbers (e.g. hidden and `submit: false`, seeded by prefill). */
      readonly valueChips?: FieldValueChips;
      /** Read-only display of a value the viewer may not see: the value (or the mask the query
       *  returns) shows muted with a lock icon instead of a replacement text. */
      readonly concealed?: true;
      /** Pill next to the label, e.g. "price source open" in `warn`. `label` is an i18n key; `field` names a
       *  value field of the form or record whose non-empty text is the pill text (no text: no pill). */
      readonly badge?: FieldBadge;
      /** Value field whose non-empty text shows as a muted small hint under the field
       *  (e.g. "From the buyer: Skoda Octavia"). */
      readonly hintField?: string;
      /** Leaves the field out below `sm`; its value is still submitted. */
      readonly hideOnNarrow?: true;
      /** projectionDetail `fields` sections only: buttons right beside the value in the same cell,
       *  shown with an empty value too. Rejected on every other screen kind. */
      readonly actions?: readonly RowAction[];
      /** Read-only display (projectionDetail and entityEdit read mode): a copy button beside the value puts it on the clipboard. Only for `text` fields (other types would copy the raw value, not the displayed one). Not shown for an empty value. */
      readonly copyable?: boolean;
      /** Marks this field as a reference lookup instead of a plain value —
       *  for projectionDetail fields, which have no `EntityDefinition` to
       *  carry a real `reference` field type. Same target convention as
       *  `parseRefTarget` (and `ListColumnSpec.refEntity`): an entity name
       *  (same feature) or `feature:entity` (cross-feature). Ignored on
       *  `entityEdit` fields, where the field's own declared type always
       *  wins. */
      readonly refEntity?: string;
      /** Row field on the referenced entity shown as the label (default
       *  "id"). Only meaningful together with `refEntity`. */
      readonly refLabelField?: string;
      /** Text format for projectionDetail fields, which have no `EntityDefinition`
       *  to carry it: a read-only value renders as a `mailto:`/`tel:` link.
       *  Ignored on `entityEdit` fields, where the field's own `format` wins. */
      readonly format?: "email" | "phone";
      /** Embedded-list fields only (`createEmbeddedListField`). */
      readonly embeddedList?: EmbeddedListEditSpec;
      /** Fills an empty value when the create form opens; the update form and
       *  values from URL params or a handoff are never touched. Unlike a
       *  field `default`, it is not applied server-side. */
      readonly prefill?: EditFieldPrefill;
    };

/** Pill next to a field label: a fixed i18n `label`, or the text of another value `field`. */
export type FieldBadge =
  | { readonly label: string; readonly tone: SelectOptionTone }
  | { readonly field: string; readonly tone: SelectOptionTone };

export type FieldAffix = string | { readonly field: string };

/** A label or help text: an i18n key, a key whose `{placeholder}`s are filled from form values
 *  (`params` maps each placeholder to the name of a form field, hidden fields count), or a key
 *  picked by the current value of another form field (`byField`): `keys[value]`, else `otherwise`.
 *  Why: an enum value cannot be a placeholder that yields a label. */
export type FieldTextRef =
  | string
  | { readonly key: string; readonly params: Readonly<Record<string, string>> }
  | {
      readonly byField: string;
      readonly keys: Readonly<Record<string, string>>;
      readonly otherwise: string;
    };

/** One toggle chip: while active, its `params` are merged into the query payload. */
export type FieldAiAssistChip = {
  /** i18n key of the chip label. */
  readonly label: string;
  readonly params: Readonly<Record<string, string | number | boolean>>;
};

export type FieldAiAssist = {
  /** Qualified query name, run with the form's context payload (the `load` id of an actionForm,
   *  else the drawer row's prefill values) plus the `params` of the active chips. */
  readonly query: string;
  /** Key in the query result written into the field; the value must be a string. */
  readonly resultField: string;
  /** Key in the query result with a short note for the user (e.g. "could not rewrite, draft unchanged"). Shown as a quiet line under the field until the next result without one. */
  readonly noteField?: string;
  /** Other fields of the same form whose current values are sent in the payload (under their
   *  field names). Changing one of them runs the query again and replaces the text. */
  readonly contextFields?: readonly string[];
  /** Default `true`: a change of a `contextFields` field re-runs the query while the field is empty or AI-written. `false`: the context values are only sent along; just a chip or the typed instruction runs the query. */
  readonly autoRun?: boolean;
  readonly chips?: readonly FieldAiAssistChip[];
  /** Adds an input where the user types a free instruction; it is sent under `param`. */
  readonly prompt?: {
    readonly param: string;
    /** i18n key of the input's placeholder. */
    readonly placeholder?: string;
  };
};

export type FieldValueChips = {
  /** Name of a field of the same form whose value is an array of numbers. For `money`, minor units. */
  readonly from: string;
};

export type FieldFillAction = {
  /** i18n key (falls back to the literal) of the button label. */
  readonly label: string;
  /** Qualified query name, run with the current form values picked by `params`. */
  readonly query: string;
  /** Key in the query result written into the field; the value must be a
   *  string or a number, anything else counts as a failed fill. A date field
   *  takes only a `yyyy-mm-dd` string. */
  readonly field: string;
  /** While the condition is false for the current form values the field renders without the button. */
  readonly visible?: FieldCondition;
  /** Form fields sent as the query payload (none: an empty payload). */
  readonly params?: RowFieldExtractor;
  /** Result fields of the query shown as "label: value" rows under the field after a fill, until the user changes the value by hand. Same shape as `successFacts` of an actionForm. */
  readonly facts?: readonly ActionFormSuccessFact[];
};

export type FieldCodeRequest = {
  /** Qualified write-handler name, called with an empty payload. */
  readonly handler: string;
  /** i18n key of the button label. */
  readonly label: string;
  /** i18n key of the note shown under the field once the call succeeded. */
  readonly sentText: string;
  /** Key of the handler's result data whose string value is written into `targetField`. */
  readonly resultField: string;
  /** Text field of the same form that receives the value. */
  readonly targetField: string;
};

export type EmbeddedListEditSpec = {
  /** Sub-fields shown as read-only cells; every other cell stays editable. */
  readonly readOnlyCells?: readonly string[];
  /** Sub-fields that only steer a row (e.g. the kind that decides which controls
   *  appear) and are not shown on phone cards; the desktop table still shows them. */
  readonly cardHiddenCells?: readonly string[];
  /** `true` keeps the rows as they are: no add, remove, duplicate, move or
   *  paste-appended rows. Cells stay editable (unless in `readOnlyCells`). */
  readonly fixedRows?: boolean;
};

export type EditFieldPrefill =
  | { readonly kind: "today" }
  | {
      readonly kind: "currentUser";
      readonly property: "displayName" | "email" | "id";
    };

/** Presentation options every section kind of a projectionDetail takes. */
export type EditSectionPresentation = {
  /** i18n key of the tab name when the layout is in tabs mode. Without it the tab is named after the title of the first section with that tab id. */
  readonly tabLabel?: string;
  /** i18n key of a short text mark drawn as a pill beside the tab name (e.g. "New"), next to the count. Like `tabLabel`, the first section with that tab id that sets it wins. Only on the tabs of a projectionDetail. */
  readonly tabBadge?: string;
  /** Keeps the section `title` as the card heading on a tab with this single section; by default that title is hidden because the tab name already says it. */
  readonly showTitleInTab?: true;
  /** Component drawn directly under this section's card, in its column (also beside photos); same `{ react: { __component } }` form as `slots.afterForm`, receiving the same props. */
  readonly after?: PlatformComponent;
  /** Leaves the section out below `sm`. Exclusive with `showOnNarrowOnly`. */
  readonly hideOnNarrow?: true;
  /** Shows the section only below `sm` (e.g. a compact facts block for phones). */
  readonly showOnNarrowOnly?: true;
  /** `false` leaves the section title out below `sm` (phone); the title stays from `sm` up. */
  readonly titleOnNarrow?: false;
  /** Needs `layout.sectionStyle: "cards"`. From `lg` up, consecutive rendered sections share one row of six columns: `"half"` takes three, `"third"` two, `"two-thirds"` four (a 2:1 row is `"two-thirds"` next to `"third"`). A section that does not fill its row stays left. Below `lg` every section is full width. Not with `showOnNarrowOnly`. */
  readonly width?: "half" | "third" | "two-thirds";
  /** Needs `layout.sectionStyle: "cards"` and a rendered section before it: from `lg` up the section stands in the same grid cell as the section before it, under that card, instead of taking a cell of its own (e.g. a second card under a `"third"` card beside a `"two-thirds"` one). Its own `width` is ignored there. Not with `showOnNarrowOnly`. */
  readonly stackWithPrevious?: true;
};

// A section is a normal field-grid (default — `kind` omitted keeps every
// existing screen-def working), an extension slot that mounts a feature-
// provided component, or a related-list of other records. The extension
// component is resolved client-side by name (same `__component` marker as
// custom screens / column renderers) and receives the host entity name +
// id, so a bundled feature (e.g. custom-fields) can load and persist its
// own data inside the form. `relatedList` runs its own query instead —
// see `EditRelatedListSection`.
export type EditSectionSpec =
  | EditFieldsSection
  | EditExtensionSection
  | EditRelatedListSection
  | EditWriteFormSection
  | EditStepListSection
  | EditChartSection;

type EditFieldsSectionBase = EditSectionPresentation & {
  /** Kebab-case tab id, used as the `?tab=` value. Required by the
   *  boot-validator when the enclosing `EditLayout.mode` is "tabs". */
  readonly id?: string;
  /** projectionDetail only: shows the section (and its tab) only while the loaded record matches,
   *  same `{ field, eq | ne | in | notIn }` syntax as a field's `visibleWhen`. `field` must be an
   *  output field of the detail query. */
  readonly visibleWhen?: Exclude<FieldCondition, boolean>;
  readonly kind?: "fields";
  /** Optional. Without a title the section only renders its fields (no h3
   *  heading) — for flat forms (card title + fields directly, a single
   *  section) as in most shadcn form patterns. */
  readonly title?: string;
  /** Optional help text under the block heading (i18n key or raw string,
   *  like `title`) — makes a form usable without training instead of
   *  falling back to custom JSX for help text. Renders through the same
   *  `subtitle` slot as `FormProps.subtitle`. Works without `title` too
   *  (subtitle-only section). */
  readonly description?: string;
  /** i18n key of a short text shown instead of `description` below `sm`. */
  readonly descriptionNarrow?: string;
  readonly columns?: number;
  /** Screen forms and drawers lay fields out as a flow: each field is sized by its type and
   *  `columns` is ignored. `flow: false` switches the section to a grid of `columns` equal cells. */
  readonly flow?: boolean;
  /** Rendered left of the section title, `text-muted-foreground` — closed
   *  IconKey vocabulary into the ICONS registry (renderer/web), analogous
   *  to EditFieldSpec.icon. No title → no icon, and no heuristic derives
   *  one from the title (titles are free i18n strings). */
  readonly icon?: IconKey;
  /** Record field rendered as a count badge in the tab label when the
   *  enclosing `EditLayout.mode` is "tabs" (e.g. an open-items counter).
   *  Ignored outside tabs mode or when the field's value is not a finite
   *  number. */
  readonly countField?: string;
  /** Short line (i18n key) under this step's title in the wizard step rail
   *  and in the "up next" box. Wizard layouts only; unlike `description` it
   *  is not shown inside the step. */
  readonly subtitle?: string;
  /** Wizard layouts only: text under this step's title in the "up next" box while the step before it is active; falls back to `subtitle`. */
  readonly upNextHint?: string;
  /** Wizard layouts only: field of this section whose formatted value shows under the step label in the step rail once the step is done. Needs a field of this section. */
  readonly summaryField?: string;
  /** Rendered top-right in the section's Card title row — same
   *  navigate/drawer/writeHandler dispatch as `ProjectionDetailScreenDefinition.actions`,
   *  evaluated against the same record. Every action must resolve an icon
   *  (declared or id-derived); the boot-validator rejects one that doesn't. */
  readonly actions?: readonly RowAction[];
};

export type EditFieldGroup = {
  readonly title: string;
  readonly fields: readonly EditFieldSpec[];
  /** Edit mode renders 2 columns by default. In read mode only a declared value turns the group
   *  into a label/value grid; without it the stacked layout stays. */
  readonly columns?: number;
};

/** Either a flat `fields` grid or titled `groups` cards, never both: the groups branch has no
 *  `fields` key, so a raw `.fields` read on a section does not compile — use `sectionFieldSpecs`. */
export type EditFieldsSection = EditFieldsSectionBase &
  (
    | { readonly fields: readonly EditFieldSpec[] }
    | {
        /** Splits the section into multiple titled cards instead of one flat grid; fields named
         *  here still need to exist. */
        readonly groups: readonly EditFieldGroup[];
      }
  );

/** One step of an `EditStepListSection`; `status` renders as a pill in `statusTone`. */
export type StepListItem = {
  readonly title: string;
  readonly status?: string;
  readonly statusTone?: SelectOptionTone;
  readonly description?: string;
};

/** Vertical numbered step list (circles joined by a line), fed from one field of the detail
 *  query. Only supported on projectionDetail. Several sections sharing one `id` stack inside one
 *  tab, e.g. fields, relatedList and stepList under "Overview". */
export type EditStepListSection = EditSectionPresentation & {
  readonly id?: string;
  readonly visibleWhen?: Exclude<FieldCondition, boolean>;
  readonly kind: "stepList";
  readonly title?: string;
  /** `"above-tabs"` draws the list above the tab strip, below the banner and steps panel, instead of inside its tab; it then shows on every tab while `visibleWhen` holds. Needs projectionDetail; the section drops out of the tab strip. */
  readonly placement?: "above-tabs";
  /** Output field of the detail query holding a `StepListItem[]`. */
  readonly field: string;
  /** Record field whose value (i18n key or literal text) is the section title, for a heading that depends on the record ("Rent increase 2027"). An empty value falls back to `title`. */
  readonly titleField?: string;
  /** i18n key (or literal text) under the section title, like a chart section's `subtitle`. */
  readonly subtitle?: string;
  /** Record field whose value (i18n key or literal text) is the subtitle, for a line that depends on the record. An empty value falls back to `subtitle`. */
  readonly subtitleField?: string;
  /** Present only so section-actions readers accept the union; a step list has no title-row actions. */
  readonly actions?: undefined;
};

/** Chart fed from one field of the detail query, same look and data shape as a dashboard chart panel
 *  (`DashboardChartSpec`). Only supported on projectionDetail. Several sections sharing one `id` stack
 *  inside one tab, like `EditStepListSection`. */
export type EditChartSection = EditSectionPresentation & {
  readonly id?: string;
  readonly visibleWhen?: Exclude<FieldCondition, boolean>;
  readonly kind: "chart";
  readonly title: string;
  /** i18n key under the title. */
  readonly subtitle?: string;
  /** Record field whose text (i18n key or literal text) is the subtitle, for a sentence that depends on the record. An empty value falls back to `subtitle`. */
  readonly subtitleField?: string;
  /** Output field of the detail query holding the chart data in the shape the chart kind's query returns on a dashboard (e.g. `{ points, windowStartMs, windowEndMs }` for "timeseries"). */
  readonly field: string;
  readonly chart: DashboardChartSpec;
  /** Buttons in the chart card's title row, top right (e.g. "Change size" next to a usage chart). Same dispatch as `EditFieldsSection.actions`, evaluated against the loaded record. */
  readonly actions?: readonly RowAction[];
};

export type EditExtensionSection = EditSectionPresentation & {
  /** Kebab-case tab id, used as the `?tab=` value. Required by the
   *  boot-validator when the enclosing `EditLayout.mode` is "tabs". */
  readonly id?: string;
  /** projectionDetail only: shows the section (and its tab) only while the loaded record matches,
   *  same `{ field, eq | ne | in | notIn }` syntax as a field's `visibleWhen`. `field` must be an
   *  output field of the detail query. */
  readonly visibleWhen?: Exclude<FieldCondition, boolean>;
  readonly kind: "extension";
  readonly title: string;
  /** Wizard layouts only: intro text above the step, same slot as `EditFieldsSection.description`. */
  readonly description?: string;
  /** Wizard layouts only: short line under this step's title in the step rail and the "up next" box. */
  readonly subtitle?: string;
  /** Wizard layouts only: text under this step's title in the "up next" box while the step before it is active; falls back to `subtitle`. */
  readonly upNextHint?: string;
  /** Wizard layouts only: field whose formatted value shows under the step label once the step is done. On an `actionForm` it names a field of the screen's `fields`; elsewhere a field of a fields section of the layout. */
  readonly summaryField?: string;
  readonly component: PlatformComponent;
  /** When true, the extension registers via `useExtensionFormSubmit` and the
   *  surrounding form's Save button should activate for its dirty state.
   *  Omit/false for extensions that persist through their own dispatcher
   *  writes (e.g. notes-history NotesSection) — otherwise a read-only form
   *  shows a Save button that does nothing. */
  readonly contributesToFormSubmit?: boolean;
  /** Overrides the host-derived entity name passed to the mounted component.
   *  Required on `projectionDetail` (which has no real entity — the host
   *  value there is an internal placeholder) so a self-persisting extension
   *  like NotesSection filters/writes against the right domain entity. Takes
   *  precedence over the host value on every screen type. */
  readonly entityName?: string;
  /** Record field rendered as a count badge in the tab label when the
   *  enclosing `EditLayout.mode` is "tabs" (e.g. an open-items counter).
   *  Ignored outside tabs mode or when the field's value is not a finite
   *  number. */
  readonly countField?: string;
  /** Rendered top-right in the section's Card title row — same
   *  navigate/drawer/writeHandler dispatch as `ProjectionDetailScreenDefinition.actions`,
   *  evaluated against the same record. Every action must resolve an icon
   *  (declared or id-derived); the boot-validator rejects one that doesn't. */
  readonly actions?: readonly RowAction[];
};

/** Group key of a field value; `collapsedWhen` and server group keys both go through it. */
export function relatedListGroupKey(value: unknown): string {
  return value === undefined || value === null ? "" : String(value);
}

export function relatedListGroupHeaderLabel(
  grouping: Pick<ListTableGrouping, "label" | "labels">,
  groupKey: string,
): string | undefined {
  const labels = grouping.labels;
  return labels !== undefined && Object.hasOwn(labels, groupKey)
    ? labels[groupKey]
    : grouping.label;
}

/** Row tint rule: rows where the `FieldCondition` (`{ field, eq }`, `{ field,
 *  in }` …) holds get the tone. `bad` renders red. */
export type RelatedListRowTone = Exclude<FieldCondition, boolean> & {
  /** Light background in the tone color in addition to the left stripe. */
  readonly fill?: true;
  readonly tone: SelectOptionTone;
};

/** Explains every option of one select field (typically a status). The sentence of an option is the i18n key
 *  `<option label key>:help`, owned by the feature of the entity. `entity` defaults to the screen entity on an
 *  entityList and the section entity on a relatedList; it is required on a projectionDetail, which has no entity of
 *  its own. A qualified name `<feature>:<entity>` points at an entity of another feature. */
export type PageHelpStatusSection = {
  readonly kind: "status";
  readonly field: string;
  readonly entity?: string;
  /** i18n key of the card heading. Default: the tab title for a relatedList section, else the screen title. */
  readonly title?: string;
};

/** Free help text; `title` and `text` are i18n keys. */
export type PageHelpTextSection = {
  readonly kind: "text";
  readonly title: string;
  readonly text: string;
};

export type PageHelpSection = PageHelpStatusSection | PageHelpTextSection;

/** General help of a page: a button labelled "Explanations" (icon only below `sm`) at the end of the shell header actions opens a drawer with one card per section.
 *  The sections of relatedList sections join the help of the screen around them, after its own sections. */
export type PageHelpSpec = {
  readonly sections: readonly PageHelpSection[];
};

/** Replacement for the default "no rows" box of a list. `title`/`description`
 *  are i18n keys. `action` is a record action evaluated against an empty
 *  record on list screens (the parent record on a relatedList); its icon must
 *  resolve, same as `ProjectionDetailScreenDefinition.actions`. A narrowed list
 *  (search term or changed filters) shows the neutral "no matches" text instead. */
export type ListEmptyStateSpec = {
  readonly title: string;
  readonly description?: string;
  /** i18n key of a short usage tip, drawn as a quiet hint box under the description. */
  readonly tip?: string;
  /** Leads the `tip`; without a `tip` it draws nothing. */
  readonly icon?: IconKey;
  readonly action?: RowAction;
};

// Read-only list of related records, driven by its own query — for a
// projectionDetail screen showing e.g. a tenant's payments below the
// tenant's own fields. Only supported on projectionDetail; the
// boot-validator rejects it on entityEdit/configEdit/actionForm.
export type EditRelatedListSection = EditSectionPresentation & {
  /** Kebab-case tab id, used as the `?tab=` value. Required by the
   *  boot-validator when the enclosing `EditLayout.mode` is "tabs". */
  readonly id?: string;
  /** projectionDetail only: shows the section (and its tab) only while the loaded record matches,
   *  same `{ field, eq | ne | in | notIn }` syntax as a field's `visibleWhen`. `field` must be an
   *  output field of the detail query. */
  readonly visibleWhen?: Exclude<FieldCondition, boolean>;
  readonly kind: "relatedList";
  readonly title: string;
  /** Test id of the section's outer element, for e2e selectors that must not depend on the title or the parent id. Default derived from the title. */
  readonly testId?: string;
  /** Joins the help of the surrounding screen; a status section's entity defaults to `entity` of this section. */
  readonly pageHelp?: PageHelpSpec;
  /** Rows are aggregates or other values with no record of their own, so they lead nowhere on
   *  purpose. Declares that to the screen-conventions guard; with `rowClick`/`rowActions` it is a
   *  boot error. */
  readonly readOnly?: boolean;
  /** Fully qualified query QN. Same paged envelope as projectionList.query:
   *  `{ rows, nextCursor, total? }`. */
  readonly query: string;
  /** Query-payload key the parent record's id is passed under. Default "id". */
  readonly parentParam?: string;
  /** Server-side WHERE clause pinning this section to the parent record —
   *  sent as `payload.filter: { field, op: "eq", value: parentId }`, kept
   *  out of the user-facet `filters` array so it can't be cleared by facet
   *  interaction. Lets a tab reuse the generic `<entity>:list` query instead
   *  of a bespoke child-rows handler. Mutually exclusive with `parentParam`
   *  (the boot-validator rejects both). `field` must be a real field on the
   *  entity behind `query`, and that query's Zod schema must accept
   *  `filter` (same requirement `filter`/`facets` already have). The filter is
   *  client-supplied: any caller may omit it, so the bound query must authorize
   *  the ENTIRE row set it can return, not just the parent's children. */
  readonly parentFilter?: { readonly field: string };
  readonly columns: readonly ListColumnSpec[];
  /** Entity the query's rows belong to: an entity name (same feature) or
   *  `feature:entity`. Columns that name one of its fields render like an
   *  entityList column of that field (select as a status badge with the
   *  translated option label, dates locale-formatted, default header from the
   *  field's label key). The column's own `sortable` still decides the
   *  header sort, except on a reference field the query cannot order by its
   *  label (not in `serverSortFields`): that column never sorts, a uuid order
   *  means nothing. Without it every column renders as plain text. */
  readonly entity?: string;
  /** i18n key for the one-line hint at the left of the tab toolbar. */
  readonly description?: string;
  /** Record field of the detail record whose text (i18n key or literal text) replaces `description`, for a hint that depends on the record. An empty value falls back to `description`. */
  readonly descriptionField?: string;
  /** Right in the card header: "{n} of {m}", n counting the rows whose `field` equals `equals`, m all loaded rows. Hidden while the list has no rows. */
  readonly headerProgress?: {
    /** Row field compared with `equals`. */
    readonly field: string;
    readonly equals: string | boolean;
  };
  /** `"textBlocks"` draws every row as a box instead of a table row: `titleField` in bold with the muted `metaField` beside it, below it the multi-line `valueField` in a bordered box, and a copy button for that text. Needs `valueField`; excludes `photoGrid`. Default `"table"`. */
  readonly display?: "table" | "textBlocks";
  /** `display: "textBlocks"`: row field printed bold in the block header. */
  readonly titleField?: string;
  /** `display: "textBlocks"`: row field printed muted beside the title ("Event name · 30 characters · 27"). */
  readonly metaField?: string;
  /** `display: "textBlocks"`: row field holding the block text, the text the copy button puts on the clipboard. */
  readonly valueField?: string;
  /** `false` draws the table without its header row (a short read-only list whose columns explain themselves). Excludes `display: "textBlocks"` and `photoGrid`, which have no header. */
  readonly showHeader?: false;
  /** i18n key of a muted note under the list. */
  readonly footnote?: string;
  /** i18n key holding plural forms for the footer count ("1 Position",
   *  "3 Positionen"). Omitted: generic "entries" wording. */
  readonly itemNoun?: string;
  readonly pageSize?: number;
  /** Opt-in table behaviour: remembered state, reset, column picker, density. */
  readonly table?: ListTableOptions;
  /** Initial sort on mount. Sent to the query when `field` is in
   *  `serverSortFields`, so the first page already holds the right rows;
   *  otherwise applied client-side over the loaded rows (this section has no
   *  pager; a truncated fetch, `nextCursor !== null`, shows a hint banner).
   *  `field` must name a column with `sortable: true` — boot-validator pins
   *  that, same as `entityList.defaultSort`. */
  readonly defaultSort?: ListSortSpec;
  /** Derived by buildAppSchema, never authored (an authored value is
   *  overwritten): the columns the bound query orders itself, from its Zod
   *  `sort` param (enum literals, or for an `<entity>:list` query the fields
   *  its SQL sort accepts for every caller, so no field with its own
   *  `access.read`), plus `insertedAt` when the query can order by creation
   *  time. Absent when the query has no `sort` param. */
  readonly serverSortFields?: readonly string[];
  /** Renders a search box whose debounced term rides along as
   *  `payload.search` on this section's own query. Opt-in, unlike
   *  `projectionList.searchable` (derived from the bound query's schema): a
   *  relatedList query is an ordinary child-rows handler, so a `search`
   *  parameter in its schema is not by itself a statement that this section
   *  should offer search. The boot-validator rejects `true` when the query's
   *  Zod schema has no `search` parameter. */
  readonly searchable?: boolean;
  /** User-toggleable facet dropdowns — same explicit-label `ListFacetSpec` as
   *  `projectionList.facets` (a relatedList has no entity to derive filterable
   *  fields from). `field` must be a declared column, except for
   *  `type: "reference"`: it filters by id through the bound query's
   *  `filters` and needs a registered `entity` instead. The bound query
   *  handler must accept `filters` in its Zod schema — the boot-validator
   *  checks both. Selected values ride along as `payload.filters`. */
  readonly facets?: readonly ListFacetSpec[];
  /** Initial facet selection per facet `field`: option values (select facets) or a boolean.
   *  Applied on first render and sent in `payload.filters` of the first query; clearing the facet
   *  ("All" chip) drops it, and reset returns to it. Fields that are no facet are ignored. */
  readonly defaultFilters?: Readonly<Record<string, readonly string[] | boolean>>;
  /** Row click opens the target entity's detail screen via ObjectTarget —
   *  the `detailFor` lookup owns the entity→screen mapping, so no screenId
   *  is named here. `idColumn` names the row key holding that id (default
   *  "id"). Omit `rowClick` for a non-interactive list. */
  readonly rowClick?: { readonly entity: string; readonly idColumn?: string };
  /** Per-row actions — same type and dispatch semantics as `entityList`/
   *  `projectionList`'s `rowActions` (writeHandler dispatch with a
   *  declarative `payload` extractor, or navigate). A successful
   *  writeHandler action re-runs this section's own query, same as a
   *  projectionList row action re-running its list query. */
  readonly rowActions?: readonly ListRowAction[];
  /** Layout of the row-action column — see `RowActionMode`. */
  readonly rowActionMode?: RowActionMode;
  /** Bulk actions over checkbox-selected rows, each pointing at a writeHandler row action. Adds a checkbox column and a selection bar; without it the list has no checkboxes. */
  readonly bulkActions?: readonly ListBulkAction[];
  /** Tints rows whose field matches — a declarative rule, not a function, so
   *  the screen definition stays serializable. An array is evaluated in order, the first matching rule wins. */
  readonly rowTone?: RelatedListRowTone | readonly RelatedListRowTone[];
  /** Parent-record condition (like `visibleWhen`): while it does not match, the list draws no row-action
   *  column, no bulk actions and no inline cell editing, and a drawer `rowClick` action does not open.
   *  A `navigate` `rowClick` action keeps working because it only reads. */
  readonly rowActionsWhen?: Exclude<FieldCondition, boolean>;
  /** Rows where the `FieldCondition` (`{ field, eq }`, `{ field, in }` …) holds are greyed out and struck
   *  through, e.g. a lost offer line. The row-action column stays readable. */
  readonly struckWhen?: Exclude<FieldCondition, boolean>;
  /** Toolbar actions above the table — same type and dispatch semantics as
   *  `entityList`/`projectionList`'s `toolbarActions` ("+ Anlegen" etc.),
   *  plus `visible`/`params` evaluated against the parent record (see
   *  RelatedListToolbarAction). */
  readonly toolbarActions?: readonly RelatedListToolbarAction[];
  /** Record field rendered as a count badge in the tab label when the
   *  enclosing `EditLayout.mode` is "tabs" (e.g. an open-items counter).
   *  Ignored outside tabs mode or when the field's value is not a finite
   *  number. */
  readonly countField?: string;
  /** Tab badge counted from this section's own query (`limit: 1, totalCount: true`
   *  → `total`), so it matches the tab's rows and stays live. Tabs mode only,
   *  exclusive with `countField`; the query's Zod schema must accept `totalCount`
   *  and `limit`. */
  readonly count?: true;
  /** Rendered top-right in the section's Card title row — same
   *  navigate/drawer/writeHandler dispatch as `ProjectionDetailScreenDefinition.actions`,
   *  evaluated against the parent record. Every action must resolve an icon
   *  (declared or id-derived); the boot-validator rejects one that doesn't.
   *  Distinct from `toolbarActions` (rendered inside the DataTable toolbar) —
   *  this is the Card-level title-row action. */
  readonly actions?: readonly RowAction[];
  /** Rendered inside the section's Card in place of the table when this
   *  section's query returns zero rows. Omitted: the DataTable default
   *  ("kumiko.list.no-entries") applies. `action`'s icon must resolve, same
   *  as `actions` above. */
  readonly emptyState?: RelatedListEmptyStateSpec;
  /** Draws the rows as a tile grid of images instead of a table. Each tile shows the image and the row's `rowActions` as buttons underneath; `columns` only name the row fields. Exactly one of `imageField` and `imageUrlField`. */
  readonly photoGrid?: {
    /** Row field holding a FileRef id (or an id array, the first shows). */
    readonly imageField?: string;
    /** Row field holding an http(s) URL of the image, instead of a stored file. Any other value shows the placeholder. The browser loads the URL directly; only expose URLs the app trusts. */
    readonly imageUrlField?: string;
    /** Row field printed under the image; without it the tile reads "Photo n". Replaced by `titleField` when that is set. */
    readonly captionField?: string;
    /** Row field printed bold under the image, above `metaField`. */
    readonly titleField?: string;
    /** Row field printed muted under the title. */
    readonly metaField?: string;
    /** Row field printed in italics under the meta line. */
    readonly textField?: string;
    /** Row field whose non-empty text shows as a warn badge on the image's top left. */
    readonly badgeField?: string;
    /** On a phone (below `sm`) tiles whose `badgeField` has text come first, the rest keep their order; from `sm` up the natural order stays. */
    readonly badgeFirst?: true;
  };
};

/** Empty-state text for one parent-record state, e.g. "still running" vs. "finished without rows". */
export type RelatedListEmptyStateVariant = {
  readonly when: Exclude<FieldCondition, boolean>;
  readonly title: string;
  readonly description?: string;
};

/** The first `variants` entry whose `when` holds for the parent record replaces `title` and
 *  `description`; `action` stays. */
export type RelatedListEmptyStateSpec = ListEmptyStateSpec & {
  readonly variants?: readonly RelatedListEmptyStateVariant[];
};

// A declarative, self-persisting form section for `projectionDetail`
// (fw editable-detail-screens). Unlike the plain `fields` section — which
// projectionDetail forces read-only, see the type's own doc — this section's
// fields ARE editable and submit through their own write-handler, entirely
// independent of the (nonexistent) outer form submit. Modeled on
// `ActionFormScreenDefinition`: `fieldDefs` carries the field-type map (a
// projectionDetail's synthesized display entity has no real field types to
// draw on), `fields` the rendered order/overrides, same as
// `EditFieldsSection.fields`. Only supported on projectionDetail — the
// boot-validator rejects it on entityEdit/configEdit/actionForm, same as
// `relatedList`.
type EditWriteFormShared = EditSectionPresentation & {
  /** Kebab-case tab id, used as the `?tab=` value. Required by the
   *  boot-validator when the enclosing `EditLayout.mode` is "tabs". */
  readonly id?: string;
  /** projectionDetail only: shows the section (and its tab) only while the loaded record matches,
   *  same `{ field, eq | ne | in | notIn }` syntax as a field's `visibleWhen`. `field` must be an
   *  output field of the detail query. */
  readonly visibleWhen?: Exclude<FieldCondition, boolean>;
  readonly kind: "writeForm";
  readonly title?: string;
  readonly description?: string;
  /** i18n key of a short text shown instead of `description` below `sm`. */
  readonly descriptionNarrow?: string;
  readonly columns?: number;
  readonly icon?: IconKey;
  /** Field-type map for this section's own form — same shape as
   *  `ActionFormScreenDefinition.fields`. */
  readonly fieldDefs: Readonly<Record<string, FieldDefinition>>;
  /** Entity whose file fields of the same name this form's file fields upload as, so a handler saving them through that entity's executor binds the upload. Required when `fieldDefs` has a file, image, files or images field; the entity must declare a file field of that name. */
  readonly uploadEntity?: string;
  /** Rendered fields, in order — same shape as `EditFieldsSection.fields`.
   *  Every referenced field must have an entry in `fieldDefs`. */
  readonly fields: readonly EditFieldSpec[];
  /** Rendered top-right in the section's Card title row — same
   *  navigate/drawer/writeHandler dispatch as `ProjectionDetailScreenDefinition.actions`,
   *  evaluated against the same record. Every action must resolve an icon
   *  (declared or id-derived); the boot-validator rejects one that doesn't. */
  readonly actions?: readonly RowAction[];
};

/** A writeForm in the flow of the page, with its own submit button (or `submitWith`). */
export type EditWriteFormInlineSection = EditWriteFormShared & {
  readonly placement?: undefined;
  /** Write-handler QN dispatched on submit. The submitted values (not a
   *  diff) land 1:1 as payload, same as `ActionFormScreenDefinition.handler`.
   *  The payload carries only this section's own fields — no parent/record
   *  id is injected automatically. To thread the host record's id through,
   *  declare it in `fieldDefs` with `visible: false` on its `fields` entry:
   *  it gets prefilled from the loaded record like any other field and rides
   *  along in the submit payload without being shown in the form. */
  readonly handler: string;
  /** i18n-key for the submit button. Default: "kumiko.actions.save". */
  readonly submitLabel?: string;
  /** Id of a writeHandler action in the screen's `actions`. The section then has no submit button of its own: the action sends its own payload plus this form's current values in one write to the action's handler, after the form validated (an invalid form sends nothing). A form field named like a payload key of the action is rejected at boot; `handler` is not dispatched. */
  readonly submitWith?: string;
};

/** A writeForm pinned under the tab content on every tab (projectionDetail only, at most one per screen).
 *  Its fields sit in a compact row, its `actions` are the buttons: each writeHandler action sends its own
 *  payload plus the form's values in one write after the form validated. It has no submit button, handler
 *  or submitWith of its own and is no tab, so `id` and `title` are not needed in tabs mode. */
export type EditWriteFormFooterSection = EditWriteFormShared & {
  readonly placement: "footer";
  readonly handler?: never;
  readonly submitLabel?: never;
  readonly submitWith?: never;
};

export type EditWriteFormSection = EditWriteFormInlineSection | EditWriteFormFooterSection;

// Max width of the form container (see FormScreenShell in renderer/web).
/** "settings": 940px settings column (configEdit compact). */
export type FormWidth = "3xl" | "4xl" | "settings" | "full";

export type EditLayout = {
  readonly sections: readonly EditSectionSpec[];
  /** Default "4xl" (a centered column, narrower than list chrome), unless
   *  the app overrides it via `createKumikoApp({ screenWidth })`. Override
   *  per-screen to "3xl" for a narrower column or "full" to match list
   *  chrome. */
  readonly width?: FormWidth;
  /** Default "single". "wizard" renders one section per step (with
   *  progress + per-step validation) instead of all sections at once —
   *  boot-validator requires >= 2 sections, each with a title, when set.
   *  "tabs" renders one section per tab (projectionDetail only — the
   *  boot-validator rejects it on entityEdit, see the check for the reason);
   *  requires >= 2 sections, each with a title and an `id`. */
  readonly mode?: "single" | "wizard" | "tabs";
  /** `false` (tabs mode): below `sm` there is no tab strip, the visible sections of every tab stand one under the other. */
  readonly narrowTabs?: false;
  /** projectionDetail only: every section is a framed card with its title in the card header, also in tabs mode and for a section alone in its tab. Default: unframed blocks with an uppercase label. */
  readonly sectionStyle?: "cards";
  /** "settings-list" lays each section out as a band with a title column on
   *  the left and one hairline-separated row per field (label + help left,
   *  control right) — the familiar settings pattern, for screens that are a
   *  list of independent preferences rather than one record form. Default
   *  "form" keeps the grid of cells. */
  readonly variant?: "form" | "settings-list";
  /** Hides the asterisk after required field labels. Default false (shown). */
  readonly hideRequiredMarker?: boolean;
  /** `false` switches off the "all fields are required" hint when every field is required; each label then carries its own asterisk. */
  readonly allRequiredHint?: false;
  /** Persists in-progress wizard state as a resumable draft instead of
   *  discarding it on navigation away. */
  readonly draft?: boolean;
  /** Wizard layouts only. `aside.upNext: true` adds an "up next" box to the step
   *  rail with the following step's title and its `upNextHint` (else `subtitle`) only.
   *  The last step shows the box only with `finishDescription` (i18n key): the
   *  finish action as title, that text under it. */
  readonly wizard?: {
    readonly aside?: { readonly upNext: true; readonly finishDescription?: string };
    /** Also offers "Save and close" while creating a record (default: update mode only). */
    readonly saveAndCloseOnCreate?: boolean;
    /** Disables the finish button (and blocks the submit) while the condition holds on the form values. */
    readonly submitDisabledWhen?: FieldCondition;
  };
};

export type EntityWriteExcludedFields = {
  readonly create?: readonly string[];
  readonly update?: readonly string[];
};

export type EntityEditScreenDefinition = {
  readonly id: string;
  readonly type: "entityEdit";
  /** Default true: the screen fills the shell content height, its body scrolls
   *  inside and the pager / action bar stays pinned. `false` restores page
   *  scroll (table grows with its rows, pager below the last row, form footer
   *  in the flow). */
  readonly fillHeight?: boolean;
  readonly nav?: ScreenNavSugar;
  readonly detailFor?: string;
  readonly description?: string;
  readonly agent?: AgentScreenHints;
  /** Screen has no nav entry by design (opened via link or navved by the
   *  app); exempts it from the nav-area boot check. */
  readonly dormant?: boolean;
  /** UI-only gate, also on direct URL access; handlers still enforce access. Unmet or failed renders `fallback`. */
  readonly visibleWhen?: ScreenVisibility;
  /** Same-feature short id or cross-feature QN `<feature>:screen:<id>` shown when `visibleWhen` is unmet (default: standard notice). */
  readonly fallback?: ScreenFallback;
  /** Derived by buildAppSchema from the navigate `params` targeting this
   *  screen — the only URL query keys the create form prefills. An authored
   *  value is overwritten. */
  readonly urlPrefillFields?: readonly string[];
  /** Derived by buildAppSchema from the entity's create/update write handlers
   *  (`excludeFields`): create hides these fields, update shows them read-only.
   *  An authored value is overwritten. */
  readonly writeExcludedFields?: EntityWriteExcludedFields;
  readonly entity: string;
  /** Entity field whose value names the loaded record in the header breadcrumb (edit mode only). */
  readonly recordTitleField?: string;
  /** Focused shell while the record is open: the app header actions leave the shell header, and on phones a top bar with the record title, a back arrow to the parent list and the page-header overflow menu replaces it. Default off. */
  readonly focus?: boolean;
  /** Screen title (i18n key) with `{field}` placeholders filled from the
   *  current form values, so the title follows what the user types (create
   *  wizard: "Add {make} {model}"). Falls back to the plain title while the
   *  placeholders are still empty. */
  readonly titleTemplate?: string;
  /** Shows a saved record read-only while the condition holds for the loaded
   *  record (not for unsaved form values): all fields disabled, no save, discard
   *  or delete button; record `actions` stay. The title uses
   *  `screen:<id>.view.title`, then `screen:<id>.title`. Never applies to create.
   *  The entity's `lockedWhen` always applies as well; set this only to add a
   *  UI-only condition (either one shows the view).
   *  UI only: the update handler still has to enforce access. */
  readonly readOnly?: FieldCondition;
  readonly layout: EditLayout;
  /** Optional i18n key (or raw string) for the submit button. Default
   *  `kumiko.actions.save`. Lets the auto-edit screen show domain-specific
   *  CTAs ("Save Address", "Create item") instead of a generic "Save". */
  readonly submitLabel?: string;
  /** Default true. `false` for entities whose create runs through its own
   *  lifecycle write (e.g. incident:open with event stream + joins) instead
   *  of `<entity>:create`: suppresses the automatic "+ New" button on
   *  entityList screens of this entity and renders the create branch (call
   *  without entityId) as an error instead of a form whose submit would hit
   *  an unregistered handler. */
  readonly allowCreate?: boolean;
  /** Default true. `false` when no `<entity>:delete` handler exists
   *  (history/audit retention): suppresses the delete button in the
   *  update form. */
  readonly allowDelete?: boolean;
  /** Default false. `true` for singleton entities (exactly one record per
   *  tenant: organization, settings, tenant profile). A call without an
   *  `entityId` first resolves the existing record via `<entity>:list`
   *  (limit 1) and renders the update branch with prefill on a hit,
   *  instead of blindly creating another one. The create branch only
   *  fires when the table is empty (and `allowCreate: false` still
   *  applies there). */
  readonly singleton?: boolean;
  /** Navigate to this screen ID after a successful save (create or update).
   *  Either a same-feature short screen-ID, or a fully-qualified
   *  cross-feature screen QN (`<feature>:screen:<id>`) — the nav-router
   *  resolves both against the schema; boot-validator checks the target
   *  resolves to a registered screen. Overrides the default post-save
   *  target (the entity's list screen); delete is unaffected and still
   *  always navigates to the list. A cross-feature QN hard-couples this
   *  feature to the target at boot time — an app that doesn't mount the
   *  target feature fails the boot-validator; only use this form in a
   *  reusable feature when the target feature is guaranteed to be
   *  mounted alongside it.
   *
   *  The object form additionally names the success-payload field the
   *  navigation id comes from (`ActionFormRedirect.idFrom`) — needed when
   *  the edited record is a child and the target screen is the parent's
   *  detail screen. Update falls back to the loaded record when the
   *  success payload doesn't carry that field flatly; create falls back
   *  to the submitted form values. */
  readonly redirect?: string | ActionFormRedirect;
  /** Parent list screen (short id) for breadcrumb + nav highlighting when
   *  this screen has no nav entry of its own. Same field/semantics as on
   *  `custom`/`projectionDetail`; an explicit value here wins over the
   *  entity-list heuristic (rowAction target / same-entity entityList). */
  readonly listScreenId?: string;
  /** Optional per-field label i18n key (field name → key), overrides the
   *  default convention `<feature>:entity:<entity>:field:<name>`.
   *  Primarily for configEdit: its pseudo entity `__config-edit__` has no
   *  natural field namespace — the settings hub injects the config key's
   *  `mask.title` label here. A missing entry falls back to the
   *  convention. */
  readonly fieldLabels?: Readonly<Record<string, FieldTextRef>>;
  /** Field name -> entity whose label and option keys the field uses instead of `entity`.
   *  Set by the actionForm shim from `labelEntity`. */
  readonly fieldTextEntities?: Readonly<Record<string, string>>;
  /** Record actions. Reuses `RowAction` — analogous to
   *  `ProjectionDetailScreenDefinition.actions` (the loaded record stands
   *  in for the "row"). `rowClick` has no target here and is rejected by
   *  the boot-validator, same as on projectionDetail. Not rendered in
   *  create mode — every action targets an existing record, which the
   *  create branch doesn't have yet. By default an action renders with the
   *  secondary form actions (footer, next to copy-link/delete/cancel);
   *  `placement: "menu"` moves it into the header "…" menu, ahead of
   *  copy-link/delete. Without a header menu (drawer, card form, shell
   *  without a header slot) a "menu" action falls back to inline. */
  readonly actions?: readonly EntityEditAction[];
  readonly slots?: ScreenSlots;
  readonly access?: AccessRule;
};

export type EntityEditActionPlacement = "inline" | "menu";

export type EntityEditAction = RowAction & {
  readonly placement?: EntityEditActionPlacement;
};
