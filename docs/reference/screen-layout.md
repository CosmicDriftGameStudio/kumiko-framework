---
status: reference
verified: 2026-12-12
evidence: "packages/types/src/screen-timeline.ts; packages/framework/src/engine/boot-validator/screens-kind-rules.ts; packages/renderer/src/app/header-actions.ts; packages/renderer/src/components/list-empty-state.tsx; packages/renderer/src/app/facet-count-bridge.tsx (chip counts refresh after writes); packages/renderer/src/web/primitives/index.tsx (responsive row actions, 44px touch targets); kumiko-framework#3449 (step picker, phone footer); packages/renderer/src/web/primitives/narrow-pinned-footer.tsx; kumiko-framework#3421 (phone header overflow); kumiko-framework#3381 (fixed-height screens, board layouts, drawer row actions); kumiko-framework#3414 (expandable rows); packages/types/src/screen.ts; packages/renderer/src/screen-fills-height.ts; packages/renderer/src/components/render-edit.tsx; packages/renderer/src/components/write-form-section.tsx; packages/framework/src/engine/boot-validator/screens.ts; packages/renderer/src/app/config-edit-action-row.tsx; packages/renderer/src/app/__tests__/config-edit-actions.test.tsx; packages/framework/src/engine/boot-validator/screens-kind-config-edit.ts; packages/renderer/src/app/projection-detail-navigation.ts; packages/types/src/screen-projection.ts (footerActions, footerHint, initialTab); packages/types/src/screen-action-form.ts; packages/types/src/screen-entity-edit.ts (aiAssist, valueChips, stepList, photoGrid); packages/renderer/src/app/__tests__/projection-detail.test.tsx; packages/framework/src/engine/boot-validator/action-wiring.ts; packages/framework/src/engine/boot-validator/screens-kind-entity-list.ts (trash); packages/renderer/src/web/primitives/dialog.tsx; packages/renderer/src/components/query-options-select.tsx; packages/renderer/src/components/render-edit-section-kinds.tsx; packages/renderer/src/app/use-projection-detail-data.ts"
---

# Screen layout: fixed height, dimensions and declarative layout props

Change how a list, form or detail page looks and behaves, mostly with one line on the screen.

```ts illustration {6}
r.screen({
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title", "status"],
  fillHeight: false, // the page scrolls instead of the table
  searchPlaceholder: "tasks:list.search",
});
```

## Find your option

| I want | Option |
| --- | --- |
| **List** | |
| chips and buttons on rows | [Filters and row actions](#list-filters-and-row-actions) |
| one saved filter for list and dashboard | [Named filters](#named-list-filters-and-dashboard-tiles) |
| a related list under each row | [Expandable rows](#expandable-rows) |
| get deleted rows back | [Trash](#trash-view-on-an-entitylist) |
| pills, phone links, sort order | [Columns and rows](#list-columns-and-rows) |
| a button in the page header | [Primary actions](#primary-list-actions-in-the-page-header) |
| **Form** | |
| not-found, wizard, prefill | [Forms](#forms) |
| help texts, chips, AI helper | [Action forms](#actionform-and-form-options) |
| choices that are locked | [Option rows](#option-rows-with-disabled-hint-and-aside) |
| choices as cards | [Radio cards](#radio-cards) |
| a button on a settings page | [configEdit actions](#configedit-action-rows) |
| **Detail page** | |
| tabs, steps, footer | [Tabs and sections](#projectiondetail-footer-tabs-steps-and-sections) |
| a chart | [Charts](#detail-chart-section) |
| several facts under the title | [Header subtitle](#header-subtitle-with-several-parts) |
| **Row actions** | |
| a form in a side panel | [Drawer](#drawer-row-actions) |
| run browser code | [Client actions](#client-action-row-actions) |
| say why a button is off | [Disabled with a reason](#disabled-actions-with-a-reason) |
| protect a delete | [Type to confirm](#type-to-confirm) |
| **Everything else** | |
| labels, icons, badges | [All declarative props](#declarative-props) |
| height and sizes | [Height](#fillheight), [Dimensions](#dimensions) |
| header and phones | [Page header](#pageheader-slot), [Phone width](#phone-width) |
| hide a button or screen by a rule | [Gates](#gates-fallbacks-and-parent-values) |
| a time axis | [Timeline](#timeline-screen) |

## List filters and row actions

`facets` puts filter chips above the list, `rowActions` adds buttons to each row.

```ts illustration {2}
facets: {
  status: { display: "chips", showCounts: true, hideEmpty: true },
},
defaultFilters: { status: ["open"] },
```

<details>
<summary>Full example, all options, counts, groups and row tones</summary>

A list screen with chip filters and a button on each row. `status` is a `select` field with `filterable: true`:

```ts illustration
r.screen({
  id: "campaign-list",
  type: "entityList",
  entity: "campaign",
  columns: ["title", "status"],
  facets: {
    status: {
      display: "chips",
      showCounts: true,
      hideEmpty: true,
      extraOptions: [{ id: "all", label: "campaigns.filter.all", values: [] }],
    },
  },
  defaultFilters: { status: ["open"] },
  rowActionMode: "adaptive",
  rowActions: [
    {
      kind: "writeHandler",
      id: "mark-posted",
      label: "campaigns.action.mark-posted",
      handler: "campaigns:write:campaign:mark-posted",
      display: "button",
    },
  ],
});
```

| Option | What it does |
| --- | --- |
| `facets.<field>.display` | `"select"` (default): dropdown with checkboxes. `"chips"`: one chip per option, single choice. `"range"`: "from" and "to" inputs for number fields. |
| `facets.<field>.showCounts` | Shows the number of matching rows on each chip. |
| `facets.<field>.hideEmpty` | Hides chips with no matching rows. A selected chip stays visible. |
| `facets.<field>.extraOptions` | Adds choices of your own, at the start unless `position: "end"`. `values: []` means no filter. |
| `facets.<field>.narrowPlacement` | `"behind-filter"`: on phone width the facet opens behind the filter icon. |
| `facets.<field>: false` | Hides the control. The filter stays active through `defaultFilters` and the URL. |
| `defaultFilters` | Preselected values per field. Applies only while the URL has no value for that field. |
| `rowActionMode` | `"adaptive"` (default): one primary action as a link, the rest in the row menu. `"inline"`: every action inline. `"menu"`: every action in the row menu. |
| `rowActions[].display` | How an inline action looks: `"button"`, `"link"`, `"icon"`, `"responsive"` or `"text"`. |

Chips and counts:

- A click on a chip sets its `values`. A chip with empty `values` clears the facet.
- Counts come from the list query itself: one grouped request (`aggregate: { groupBy: <field> }`) per counted facet, with the other facets, the search and the active named filter applied and the facet's own selection left out. A chip's count is the sum of its values' groups. A chip without values counts every row. If the answer is cut at 200 groups, the chips show no number. `hideEmpty` needs the counts.
- Counts refetch after every write the list starts (row action, toolbar action, drawer, expanded row) and follow the entity's live events like the rows do.
- Choosing "no filter" is stored in the URL as `~`, so the default does not come back.

Row actions:

- With `display` set, the row-action column keeps that action inline next to the menu even in the adaptive layout.
- `display: "responsive"` shows a button with icon and label in the table (768px and up) and only the icon in the narrow card layout, with the label as accessible name and tooltip. An action without a resolvable `icon` stays a labelled button. `"button"`, `"link"` and `"icon"` keep their look on every width.
- Below 768px, icon-only row actions and the expand arrow have a 44px touch target.
- The native app draws the first `display: "button"` action a row offers as a button at the end of the row. The other `display` values change nothing there. Every action stays in the row menu and, on the iPhone, the swipe.

Groups and row tones:

- relatedList and expandableRow group through `table.grouping: { field, label?, labels?, collapsedWhen? }`. Groups, counts and header measures come from the server, so the bound query must accept `aggregate`. Every group gets a header. Without `label` or a `labels` entry it shows the group value. An expandableRow takes only `table.grouping` with a fixed `field`, no `userChoice`. The old `groupBy` key is a boot error.
- `rowTone` is a field condition plus a tone, for example `{ field: "status", eq: "failed", tone: "bad" }`.
- A DataTable primitive that has no support for `serverGroups`, `rowTone` or `filterFacets[].chips` (for example a native renderer) shows the flat list and the default facet control.

</details>

## Named list filters and dashboard tiles

Write a filter once on the entity and use it in the list and on a dashboard tile.

```ts illustration {2}
// list screen
namedFilters: [{ id: "overdue", label: "tasks.filter.overdue" }],
```

<details>
<summary>Entity, list and tile code, and the rules</summary>

```ts illustration
// entity
namedFilters: {
  overdue: {
    access: { roles: ["Admin"] },
    filters: async ({ ctx, now }) => [{ field: "id", op: "in", value: await overdueIds(ctx, now) }],
  },
},
// list screen
namedFilters: [{ id: "overdue", label: "tasks.filter.overdue" }],
// dashboard stat
{ kind: "stat", id: "overdue", query: "tasks:query:task:list", valueField: "total",
  params: { namedFilter: "overdue", limit: 1, totalCount: true },
  navigate: { screen: "task-list", namedFilter: "overdue" } }
```

- The rule lives once on the entity. The default list query resolves `namedFilter` and appends the conditions to `filters`; the tile counts through that query and the click opens the list with `<screenId>.filter=<id>`, so tile and list cannot drift.
- An empty `in` list matches no rows. An unknown name is a validation error on `namedFilter`, a failed `access` rule is `access_denied`; the list then shows its error state and the chip stays removable.
- While the filter is active, `defaultFilters` are not applied.
- A projectionList takes `namedFilters` only when its query schema has a `namedFilter` key. A custom query handler must pass the resolved conditions into `executor.list` as `filters`, because only that path applies the field-read and PII guards.
- `defaultNamedFilter` on a projectionList names one id of `namedFilters`. While the URL carries no filter that chip is active and its filter goes with every list and count query, also for a list embedded as a dashboard panel. The user can switch to another chip but not turn the default off. Boot fails when the id is not declared.
- A condition on a field the entity does not have fails the request with an internal error instead of being dropped, so a typo cannot widen the queue.
- The boot validator requires for `navigate`: the target is an entityList or projectionList, the id is declared there, `query` equals the target's list query, `params.namedFilter` equals `navigate.namedFilter`, and a static `filter` on the target is repeated in `params.filter`.
- A stat with `navigate` sends only its own `params`, never the dashboard filter, time range or record params, because the list it opens cannot carry them.
- A stat group hidden by `visibleWhen` does not mount its stats, so their queries do not run.

</details>

## Expandable rows

`expandableRow` puts a related list under each row.

```ts illustration {1}
expandableRow: {
  kind: "relatedList",
  title: "campaigns.posts.title",
  query: "campaigns:query:campaign-post:list",
  parentFilter: { field: "campaign" },
  columns: ["datum", "kanal", "status"],
},
```

<details>
<summary>Full example and how the open area behaves</summary>

`expandableRow` on an entityList puts a related list under each row. It takes the same fields as a projectionDetail `relatedList` section, without `id`, `countField` and `count`. The row's `id` is the parent id, passed through `parentFilter` or `parentParam` as in a tab.

```ts illustration
expandableRow: {
  kind: "relatedList",
  title: "campaigns.posts.title",
  query: "campaigns:query:campaign-post:list",
  parentFilter: { field: "campaign" },
  entity: "campaignPost",
  columns: [{ field: "datum", sortable: true }, "kanal", "status"],
  rowActions: [
    {
      kind: "writeHandler",
      id: "mark-posted",
      label: "campaigns.action.mark-posted",
      handler: "campaigns:write:campaign-post:mark-posted",
      payload: { pick: ["id"] },
    },
  ],
},
```

- An arrow button in a narrow first column opens and closes the area. It is a real button with `aria-expanded`, so Tab, Enter and Space work, and it never triggers the row click. Several rows can be open at once, and they stay open across reloads, sorting and paging.
- The area sits on the muted surface directly under the row: title and `actions` on top, then the list without its own card frame. The pager and the fixed screen height stay as they are; the area scrolls with the rows.
- A successful write from the area (row action, toolbar action, emptyState action, drawer submit) reloads the related list and the parent list, so a counter on the parent row updates.
- `entity` (also available on projectionDetail relatedList sections) names the entity behind the query rows, as an entity name or `feature:entity`. Columns that name one of its fields render like entityList columns: a select as a status badge with the translated option label, dates locale-formatted, and the header from the field's label key. The column's own `sortable` still decides the header sort. Without `entity`, every column is plain text.
- The boot validator checks the area like a relatedList section (query, columns against the output schema, handlers, rowClick target, defaultSort, search and facets).
- Custom DataTable primitives (for example a native renderer) implement `expandedRowIds`, `onToggleRowExpanded` and `renderExpandedRow` from `DataTableProps`. A primitive that ignores them renders the list without the arrow column.

</details>

## Trash view on an entityList

With `softDelete` on the entity, a "Trash" chip lists deleted rows and lets users restore them.

```ts illustration
trash: {},
```

<details>
<summary>Requirements and how long rows are kept</summary>

Use `trash` when users should be able to get deleted rows back. It adds a "Trash" chip to the filter row that lists only the deleted rows. In that view the row action becomes "Restore"; search, bulk actions, create and row click are off.

- The entity needs `softDelete` and a registered restore handler, `<feature>:write:<entity>:restore`. `r.crud` registers it. Boot fails without `softDelete` on the entity or without the registered restore handler.
- The trash view shows "Permanently deleted after N days". N is the tenant's soft-delete period, the config key `soft-delete:config:grace-days` (default 30, 30 for global entities). The list query returns it as `retentionDays` when `onlyDeleted` is set. The framework's `soft-delete:job:cleanup` job forgets rows after that period, so there is nothing to set on the screen.

See the [list table options recipe](/en/samples/recipes-list-table-options/).

</details>

## List columns and rows

Small column options: second pill, phone links, buttons and default sort.

```ts illustration
defaultSort: { field: "insertedAt", dir: "desc" }, // newest first
```

<details>
<summary>All column and row options</summary>

- `pillField` / `pillToneField`: a second pill beside the column value; `pillToneField` names the row field that holds the tone and needs `pillField`.
- `renderer: { format: "phone" }` shows the value as a `tel:` link. For `relativeTime` and its options see `docs/reference/field-formats.md`.
- `display: "button"` on a dashboard list column draws a screen link as a small outline button; `variant: "primary"` draws it filled.
- `narrowInline: true` columns sit in a wrapping row with natural widths in the phone card; only a single over-long element is truncated.
- A list that shows its `emptyState` has no entry-count footer.
- A link (dashboard tile, `notice.link`, row action) that opens a list with a plain search param named like one of its filterable fields (`params: { status: "open" }`) opens it with that filter set; the user can remove it like any chip. A param naming no filter is ignored. The list mounts only after the param moved into its filter key, so no unfiltered query goes out first.
- A row click does not fire for clicks from controls inside custom cells (button, link, input) or from content portaled out of the row, such as a drawer or menu.
- A banner with actions wraps below its text on phones: text first, actions on their own line.
- An entityList sorts on the base columns `insertedAt` and `modifiedAt` without a declared field: list the column and set `defaultSort: { field: "insertedAt", dir: "desc" }` for newest first. The list handler orders by the column with the id as tie-breaker, also across cursor pages.

</details>

## Primary list actions in the page header

A toolbar action with `style: "primary"` moves into the page header, next to the create button, unless it has a `confirm` dialog.

```ts illustration {2}
toolbarActions: [
  { kind: "navigate", id: "show-terminated", label: "rental.action.showTerminated", style: "primary", screen: "lease-list-terminated" },
],
```

<details>
<summary>Order, phones and actions with a confirm dialog</summary>

Every toolbar action with `style: "primary"` and no confirm dialog renders in the page header, left of the create button, in declaration order. The create button stays rightmost. Promoted actions no longer appear in the list toolbar. On phones they become entries of the "…" menu when the list has a create button, so the create button keeps its icon slot.

A primary action with `confirm` stays in the toolbar, so the dialog opens next to the list it acts on.

</details>

## Forms

Forms handle unknown records, wizards and redirects for you. With `submitPrefilled`, a row action opens a form that is ready to submit.

```ts illustration {4}
// projectionList row action
{ kind: "navigate", id: "rotate", label: "actions.rotate", screen: "webhook-subscriber-rotate", params: { pick: ["id"] } }
// target screen
submitPrefilled: true,
```

<details>
<summary>Not found, wizards, redirects, success boxes and loading values</summary>

- An entityEdit or projectionDetail opened with an unknown or deleted record id shows an empty state (`kumiko.record.not-found.*`, localized) with a back button: to `returnTo` when present, otherwise to the entity's list screen (projectionDetail: `listScreenId` or the list of `detailFor`). Without a target there is no button.
- `submit: false` on an edit field keeps it out of the payload. Validation and rendering stay as they are.
- `footerActions` on an actionForm render before the submit button. A click sets `patch` on the form values, then submits through the normal validation and write path. The patched field does not have to be in the layout.
- A `writeForm` section that is the whole tab of a `projectionDetail` tabs layout puts its submit button into the pinned form footer, right-aligned like every other save button. Outside a tab (stacked sections) it keeps its submit in its own title row. `writeForm` is a `projectionDetail`-only primitive; the boot validator rejects it on other screen types.
- Wizard sections take `subtitle`; with `layout.wizard.aside.upNext` the step rail shows the next step's title and subtitle (not on the last step). `titleTemplate` follows what the user types and falls back to the screen title while a placeholder is empty.
- A wizard that edits an existing record shows each step as done by data, not position. A fields step is done when its fields validate (hidden fields and root issues ignored) and at least one visible, editable field that is not a select or boolean holds a non-empty value (`null`, `""`, `[]`, `0`, `false` and a money amount of 0 count as empty), or when the user passed it with Next. Every non-current step is a jump target. Jumping forward runs the same validate gate as Next on the current step and stays put with the field errors shown when it fails; jumping back is always allowed. Create-mode wizards keep position-based done state and only allow jumping back.
- Below `lg` (vertical rail) and `sm` (horizontal chips), an update-mode wizard shows the step label as an expandable step list with the same done and jump rules.
- An extension step of such a wizard gets `reportStepComplete(complete)` in its props (undefined everywhere else). Report through `useReportStepComplete(reportStepComplete, complete)` from `@cosmicdrift/kumiko-renderer` with whether the step already holds its data (`null` while it loads, which reports nothing), so the step bar shows it as done. App code needs no raw `useEffect` for this. Without a report the step is done only after the user passed it with Next.
- A `writeHandler` record action (projectionDetail and entityEdit header and section actions) takes an optional `redirect`, the same forms as entityEdit `redirect` (screen id or `{ screen, idFrom, tab? }`; `tab` opens that tab of a projectionDetail target). A valid `returnTo` wins over it. The boot validator rejects a target that is not a registered screen. List row actions ignore it.
- A `writeHandler` record action that deletes the shown record (handler ends in `:delete` and the payload `id` is the record id, which the default payload satisfies) leaves the screen after success without any config: `returnTo`, else `redirect` if set, else `listScreenId` or the entity's list screen. With none of them the screen refetches.
- `successMessage` on an actionForm is an i18n key for a confirmation above the form after a successful submit. It only shows when the screen stays put: with a `redirect` set (unless `redirect.onlyWith` names a field the success payload lacks), or when the form is hosted in a drawer, it is ignored. `{field}` placeholders resolve from the submitted values, formatted for display. A `reference` field resolves to the chosen record's `labelField` instead of its id, so a cross-tenant admin form can name the record it just changed. If that lookup fails or the row is not in the capped lookup list, the placeholder falls back to the raw id.
- `successLinks` on an actionForm keeps the screen after a successful submit and shows a box with `successMessage` (default "Done.") and one link per entry. A target resolves like `redirect`: `idFrom` names the id field in the handler's success payload, and a link to a record screen without a string id is hidden. Boot fails when `redirect` is set as well or a target is unknown. `resetOnSuccess: true` also clears the typed values after the submit (prefill stays); the box disappears with the next edit. A rejected submit keeps the values and shows the handler error.
- `redirect.onlyWith` on an actionForm names a flat field of the success payload, e.g. `redirect: { screen, searchParams: { cmd: "commandId" }, onlyWith: "commandId" }`. The form navigates only when that field is a non-empty string; otherwise it stays on the screen and shows the box from `successMessage`, `successFacts`, `successItems` and `successLinks` (default text "Done."). Only with `onlyWith` does boot accept those next to `redirect`; an empty `onlyWith` is rejected. A drawer-hosted form follows the same rule (it closes and does not navigate). Without `onlyWith` nothing changes.
- `fillAction` writes a string or number from the query result into the field (a date field takes only a `yyyy-mm-dd` string) and makes the form dirty, like typing would. It also shows on a `readOnly` field, where the suggestion is then the only way to set a value; the value is submitted with the form. `fillAction.visible` takes the same condition as a field's `visible`; while it is false for the form values the field renders without the button. It is inert while the query runs or the whole form is locked, and a failed query or a result of another type shows an error under the field and keeps the old value. A `{ field }` affix or a `params` source must name another field of the same form; boot rejects an unknown name or an unregistered `query`. Other input kinds ignore `prefix`, `suffix` and `fillAction`, like `icon`.
- `load` on an actionForm runs `query` with `{ [idParam ?? "id"]: recordId }` and seeds the form from the result, picked to the form's fields. The record id is the route `entityId` (a navigate row action with `screen` and `entityId`), else the value under `load.idParam` in the drawer `params` or in-app handoff (how the assistant or a navigate `params.map` hands it over), falling back to the `id` of the clicked row there, else a URL `idParam` or `id` param (`idParam` first); the form shows a loading, error or not-found state instead of itself. With `load` no search param, drawer param or handoff value reaches a field, so a crafted link cannot preset values the record owns. An unchanged loaded form stays disabled unless `submitPrefilled` is set; that flag then counts the loaded values and needs no navigate `params` for hidden required fields. A drawer's `params` may name `id` without a form field of that name. Boot rejects a `load.query` that is not registered.
- A projectionList whose `query` is an entity-convention list over an entity without a `searchable` field derives `searchable: false`: no search box, and `searchable: false` needs no whitelist entry. Declaring `searchable: true` there fails boot.
- `submitPrefilled: true` on a full-page actionForm or secretMint lets a row action submit the form straight away, without the user editing anything. Every required field the layout hides with `visible: false` must be named by a navigate `params` source into the screen, otherwise boot fails. Prefer `readOnly: true` for those fields: the id comes from the URL, so a hidden field lets a crafted link point a one-click submit (a secret rotation, say) at a record the user never sees. Use `visible: false` only when the target is obvious from context. The `params` keys of such a navigation must be declared, non-sensitive fields in the target layout. Without the flag a form holding only URL-prefilled values keeps its submit disabled.

</details>

<details>
<summary>One-click submit from a row action, full example</summary>

```ts illustration
// projectionList row action
{ kind: "navigate", id: "rotate", label: "actions.rotate", screen: "webhook-subscriber-rotate", params: { pick: ["id"] } }

// target screen (SecretMintScreenDefinition)
{
  id: "webhook-subscriber-rotate",
  type: "secretMint",
  handler: "webhooks:write:subscriber:rotate",
  fields: { id: { type: "text", required: true } },
  layout: { sections: [{ fields: [{ field: "id", readOnly: true }] }] }, // visible: false only with a stated reason
  reveal: { fields: [{ field: "secret", label: "webhooks:field:secret" }] },
  submitPrefilled: true,
}
```

- An actionForm in a drawer shows `title` and `subtitle` of the opening drawer action instead of the action label.

Related: `docs/reference/theming.md` for tokens and fonts, `docs/reference/select-field.md` for the select presentation.

</details>

## actionForm and form options

Add help texts, badges, quick choices, text chips or an AI helper to fields.

```ts illustration {3}
{
  field: "dueOn",
  quickChoices: [{ label: "tasks:due.tomorrow", addDays: 1 }],
},
```

<details>
<summary>All form options</summary>

| Option | On | Purpose |
|---|---|---|
| `fieldDescriptions` | actionForm | help text under a field (field name to i18n key) |
| `fieldLabels`, `fieldDescriptions` | actionForm | an entry may be `{ key, params: { placeholder: "fieldName" } }`: the `{placeholder}` in the text is filled from the form values, hidden fields included. A description whose param value is empty is not shown. Boot rejects params that name no field of the form |
| `infoBand` | actionForm | i18n key of a short banner with a sparkles icon above the fields |
| `fieldBadges` | actionForm | `{ field: { label, tone } }`: badge next to the field's label |
| `summary.paramsFromLoad` | actionForm | fields of the `load` result that fill the summary `{name}` placeholders (static `params` win). Needs `load`; boot requires each field in the load query's `outputSchema` |
| `load.passPrefill` | actionForm | `true` sends the values a drawer or a navigation handoff opens the form with (for example `vehicleId`) in the load payload; the query's schema must accept them |
| `layout.allRequiredHint` | edit layouts | `false` keeps the per-field asterisks instead of the "all fields are required" hint |
| `aiAssist` | text, longText field | helper under the input, see below |
| `editor: "document"` | longText field | rich-text editor registered for "document" instead of a textarea; the value is an HTML string. Textarea when no editor is registered; with `aiAssist` the result is inserted as `<p>` paragraphs and `contextFields` naming a document field send its plain text. The value is HTML from the browser: the write handler must sanitize it server-side (for example `sanitizeDocumentHtml` from template-resolver). Not combinable with `fillAction` or `valueChips` |
| `flow: false` | fields section | screen forms and drawers size fields by type and ignore `columns`; `flow: false` renders `columns` equal grid cells so every field fills its cell |
| `valueChips` | number, decimal, bigInt, money field | `{ from }`: quick-pick chips from an array field of the same form |
| `quickChoices` | date field (actionForm, entityEdit) | `[{ label, addDays }]`: chips for days counted from the user's today, followed by a "Choose date" chip that opens the date picker; the chosen date is written out with its weekday below. The form stores the date. Replaces the typed date input; not combinable with `fillAction` |
| `textChips` | longText field, multiline text field | `[{ label, text }]` (i18n keys): chips beside the field label that write `text` into the field, in front of existing text. Nothing is submitted. Not for `editor` or sensitive fields |
| `prefill: { kind: "today", addDays }` | date field (actionForm, entityEdit) | fills an empty field with today in the user's time zone, shifted by `addDays` whole days |
| `display: "chips"` | multiSelect field | toggle chips with a check mark instead of checkboxes or a dropdown |
| `readOnly` | config `mask` | `mask: { title, readOnly: true }` keeps the key on the generated settings screen as a read-only value. A readOnly key that is also `required` fails at boot |

</details>

<details>
<summary>Examples: quick choices, text chips, status badge and AI helper</summary>

```ts illustration
// actionForm / entityEdit layout fields
{
  field: "dueOn",
  quickChoices: [
    { label: "tasks:due.tomorrow", addDays: 1 },
    { label: "tasks:due.in-a-week", addDays: 7 },
  ],
},
{ field: "note", textChips: [{ label: "tasks:note.no-answer", text: "tasks:note.no-answer-text" }] },

// projectionDetail header: the status badge opens a choice where the user may run the handler
header: {
  title: "title",
  status: "status",
  statusEdit: { entity: "task", handler: "tasks:write:task:set-status" },
},
```

```ts illustration
aiAssist: {
  query: "orders:query:draft-reply",
  resultField: "text",
  noteField: "note",
  contextFields: ["customerId"],
  chips: [{ label: "orders.ai.shorter", params: { tone: "short" } }],
  prompt: { param: "instruction", placeholder: "orders.ai.prompt" },
},
```

- `aiAssist`: an active chip's `params` and the typed instruction are sent to `query` together with the form's context payload (the `load` id of an actionForm, else the drawer row's prefill values). Chips stack. The string at `resultField` of the result is written into the field. `noteField` shows a short note from the result under the field until the next result without one. `contextFields` sends other form fields under their names and re-runs the query when one changes; `autoRun: false` turns that re-run off, so only a chip or the typed instruction runs the query (the context values still go along). The prompt input submits with Enter; there is no Apply button.
- `valueChips` format the text by field type (money with locale and currency, numbers with locale); the chip equal to the current value is shown pressed with a check mark.
- A read-only config field offers no "reset override" button.
- Boot rejects unknown fields, wrong field types, invalid chips, `contextFields` or `fieldBadges` that name no form field.
- A client row action takes `successMessage: false` to show no toast.

</details>

## Option rows with disabled, hint and aside

The server can lock a choice and say why.

```ts illustration {2}
[
  { value: "team", label: "Team", disabled: true, hint: "Remove 3 seats first" },
]
```

The write handler must still refuse a locked choice.

<details>
<summary>Example and rules</summary>

Use these fields when the server knows which choices are currently allowed, for example plans a tenant cannot pick yet. Each row of an `optionsQuery` result can carry `disabled`, `hint` and `aside`. `hint` and `aside` are ready-made text from the query, not i18n keys; `disabled` is a boolean. multiSelect uses `disabled` and `hint`; `aside` only applies to a select.

```ts illustration
// optionsQuery result rows
[
  { value: "pro", label: "Pro", aside: "19 EUR / month" },
  { value: "team", label: "Team", aside: "49 EUR / month", disabled: true, hint: "Remove 3 seats first" },
]
// on an actionForm field: { type: "select", options: [], optionsQuery: "note-desk:query:note:plan-options", display: "radio" }
```

- `optionsQuery` works on actionForm and configEdit fields and config keys, not on entity fields.
- A disabled row cannot be chosen in the dropdown, the radio list or the radio card. `hint` shows under its label and replaces `description`.
- A value that is already stored stays choosable, and a disabled `default` row is not suggested.
- `aside` is the right-aligned text at the top of a radio card. It only applies to a select; a row's `aside` does not turn the radio list into cards (see below).
- The renderer only mirrors the rule. A write that contains a disabled option is not stopped by it, so the write handler must refuse it.

</details>

## Radio cards

Show the choices of a select as cards.

```ts illustration
{ type: "select", options: ["pro", "team"], display: "radio", radioVariant: "card" }
```

<details>
<summary>Rules for radio lists and cards</summary>

A select shows its choices as cards with `display: "radio"` and `radioVariant: "card"`. It works for static `options` and for an `optionsQuery`, with or without `aside`. Without `radioVariant` (or with `"list"`) the choices stay a plain radio list, even when rows carry an `aside`. Boot fails for `radioVariant` without `display: "radio"`.

```ts illustration
{ type: "select", options: [], optionsQuery: "note-desk:query:note:plan-options", display: "radio", radioVariant: "card" }
```

See the [writeForm section recipe](/en/samples/recipes-writeform-section/).

</details>

## configEdit action rows

Put a button such as "Send test" under a setting.

```ts illustration {2}
actions: [
  { id: "send-test", handler: "helpdesk:write:send-test", label: "helpdesk:config.send-test.label", buttonLabel: "helpdesk:config.send-test.button", afterField: "telegramChat" },
],
```

<details>
<summary>Full example, save rules and boot checks</summary>

A `configEdit` screen can carry `actions: ConfigEditAction[]`: a button that calls a write handler, drawn as its own row directly after `afterField` (in the settings-list layout the row looks like a setting with a label, an optional description and the button).

```ts illustration
r.screen({
  id: "settings",
  type: "configEdit",
  scope: "system",
  configKeys: { telegramChat: "helpdesk:config:telegram-chat" },
  fields: { telegramChat: { type: "text" } },
  layout: { sections: [{ fields: ["telegramChat"] }] },
  actions: [
    {
      id: "send-test",
      handler: "helpdesk:write:send-test",
      label: "helpdesk:config.send-test.label",
      description: "helpdesk:config.send-test.description",
      buttonLabel: "helpdesk:config.send-test.button",
      afterField: "telegramChat",
      successMessage: "helpdesk:config.send-test.sent",
    },
  ],
});
```

- A click calls `handler` with `{}` and does not save the form. The button is disabled while the form has unsaved changes and shows the hint `kumiko.configEdit.action.saveFirst` ("Save first"; shipped in de, en, es, fr, it), so the handler always works on stored values.
- `successMessage` is an optional i18n key. Success and failure go through the action notifier (a toast on web) and fall back to a banner inside the row. A failure shows the translated error of the handler (`i18nKey`, then `message`, then `code`).
- Boot validation: `handler` must be a registered write handler, `afterField` must be a field of the layout, and the ids are unique within the screen.

</details>

## projectionDetail: footer, tabs, steps and sections

Arrange a detail page in tabs and pin its main buttons at the bottom.

```ts illustration {2}
layout: { mode: "tabs", sections: [{ id: "overview", kind: "fields", title: "order.overview", fields: ["customer"] }] },
footerActions: ["approve", "reject"],
```

<details>
<summary>All detail page options</summary>

| Option | On | Purpose |
|---|---|---|
| `footerActions` | projectionDetail | ids of `actions` shown in the pinned footer bar instead of the header, in declaration order. An id must not also be `primaryAction` or in `inlineActions`. `align: "start"` on a declared action sets it apart on the left |
| `footerHint` | projectionDetail | i18n key of a note left of the footer actions; hidden below `sm`; needs `footerActions` |
| `initialTab` | projectionDetail | `[{ when, tab }]`: the first rule whose condition holds on the record picks the tab that opens first, else the first visible tab. An explicit `?tab=` wins. Needs `layout.mode: "tabs"` |
| `slots.sidebar` | entityEdit, actionForm, configEdit | component in a sticky right column from `xl` (section navigation dropped), under the sections below `xl`; it receives the live form values |
| `slots.beforeForm` | entityEdit, actionForm | component rendered above the form fields, on web and native; it receives the live form values |
| `fileInput: { accept }` (text field) | actionForm | choose or drop a UTF-8 file into the text field; shows name and row count (CSV: without header), refuses other encodings; web only for now |
| result `downloads: [{ label, fileName, mimeType, content }]` | actionForm | one save button per file in the success box; web only, native shows none yet |
| `slots.afterForm` | projectionDetail | component rendered under the active tab's sections; it receives `activeTabId` |
| `metricsPlacement` | projectionDetail | `{ narrow: "after-guidance" }` moves the metric tiles below summary, banner and steps on screens under `md`, ahead of the tabs |
| `summary.icon` | projectionDetail | icon (`NavIconKey`) that leads the record sentence |
| `steps.moreActionsLabel` | steps panel | i18n key of a short label before each step's further actions |
| `steps.visibleWhen` | steps panel | `{ field, eq \| ne \| in \| notIn }` on the record; the panel is drawn only while it holds |
| `visibleWhen` | every section | same condition syntax on the record; a hidden section drops out of the tab strip. `field` must be an output field of the detail query |
| `photoGrid` | relatedList section | `{ imageField, captionField? }` draws the rows as image tiles with their row actions instead of a table |

</details>

<details>
<summary>Example, step list, phone footer and checks</summary>

```ts illustration
layout: {
  mode: "tabs",
  sections: [
    { id: "overview", kind: "fields", title: "order.overview", fields: ["customer"] },
    { id: "overview", kind: "stepList", field: "steps" },
    { id: "photos", kind: "relatedList", /* ... */ photoGrid: { imageField: "file", captionField: "name" } },
  ],
},
footerActions: ["approve", "reject"],
footerHint: "order.footer.hint",
initialTab: [{ when: { field: "status", eq: "open" }, tab: "overview" }],
```

- Adjacent sections that share one `id` form one tab; the first section gives label and count.
- A section `{ kind: "stepList", field, title? }` renders a numbered vertical step list from an array field of the detail query. Each item is a `StepListItem` (`title`, `status`, `statusTone`, `description`).
- Phone footer: `footerActions` stay in the pinned footer next to the primary action instead of folding into the "…" menu, also when an `align: "start"` action is mixed with others. The start group fills the row.
- With `metricsPlacement: { narrow: "after-guidance" }` the metrics and tabs stay above the tab content.
- Metrics with `format: "relativeTime"` use the UI locale unless the format sets its own.
- Boot rejects a `stepList` or `visibleWhen` field that is not an output field of the detail query. `footerHint` needs `footerActions`.

</details>

<a id="tab-panels"></a>

<details>
<summary>Tab panels and tab badges</summary>

On a projectionDetail with `layout.mode: "tabs"`, every tab except a `relatedList` renders its content in an unframed panel with the page's content padding (`--card-padding`) and a gap below the tab strip, so it lines up with the tab labels. Extension tabs must not add padding of their own. A `relatedList` tab stays flush: the table runs from edge to edge under the tab strip.

A tab badge comes from `countField` (a number field of the detail record) or, on a `relatedList` tab, from `count: true`. With `count: true` the section's own query is asked for `limit: 1, totalCount: true` as the viewer, and the badge stays live. The two options are mutually exclusive. When the viewer's roles cannot run a `relatedList` section's query, the section is removed from that viewer's schema, so it is neither shown nor counted. A metric that only jumps to that tab stays but is not clickable.

</details>

## Detail chart section

Show a series, such as payments over time, next to the fields of a record.

```ts illustration {1}
{ id: "payments", kind: "chart", title: "order.payments.chart", field: "paymentSeries", chart: { chart: "timeseries" } },
```

<details>
<summary>Full example, thresholds and copy buttons</summary>

Use a `kind: "chart"` section when a record has a series worth showing next to its fields, such as payments over time. `field` names an output field of the detail query that holds the chart data, and `chart` takes the same config as a dashboard chart panel.

```ts illustration
layout: {
  mode: "tabs",
  sections: [
    { id: "payments", kind: "fields", title: "order.payments", fields: ["orderNumber"] },
    {
      id: "payments",
      kind: "chart",
      title: "order.payments.chart",
      subtitle: "order.payments.chart-hint",
      field: "paymentSeries",
      chart: {
        chart: "timeseries",
        thresholds: [{ value: 5000, label: "order.limit", tone: "warn" }],
      },
    },
  ],
},
```

- The section is valid only on a projectionDetail. Boot rejects it elsewhere and rejects a `field` the query does not output. A section placed directly after another with the same `id` stacks in that tab.
- The renderer draws it through the optional `Chart` primitive. A platform without one shows nothing.
- `chart.thresholds` (timeseries only, boot fails on other chart kinds; see [UI widgets](/en/guides/widgets/#chart-thresholds)) work here as on a dashboard.
- `copyable: true` on a read-only field entry (`{ field: "orderNumber", copyable: true }`) or on an actionForm `successFacts` or preview fact adds a copy button beside the value. An empty value gets none.

See the [record detail layout recipe](/en/samples/recipes-record-detail-layout/).

</details>

## Header subtitle with several parts

Name several things under the title, each with a link if you like.

```ts illustration {3}
header: {
  title: "mieter",
  subtitle: [{ field: "einheit", navigate: { entity: "unit", entityId: "unitId" } }],
},
```

<details>
<summary>Full example, formats and link rules</summary>

`header.subtitle` takes a list when the line under the title names more than one thing. A part that sets `navigate` links to the referenced record.

```ts illustration
header: {
  title: "mieter",
  subtitle: [
    { field: "einheit", navigate: { entity: "unit", entityId: "unitId" } },
    { field: "liegenschaft", navigate: { entity: "property", entityId: "propertyId" } },
  ],
},
```

- A part with an empty value is left out together with its separator.
- `{ field, format }` formats the raw value with a `FormatSpec` (for example `{ format: "timestamp" }` for a date and time) before it is shown; the empty check applies to the formatted text.
- A part becomes a link only when its target resolves and the user may open it, and, for `entity`/`entityId`, the `entityId` field is not empty. Otherwise it stays plain text. A part with `navigate` that has neither `screen` nor `entity` fails at boot.
- The separator "·" is its own element, hidden from assistive tech. The parts wrap onto a new line on narrow screens.
- `subtitleHref` (external URL for the whole subtitle) only works with the string form of `subtitle`; combining it with a list fails at boot.

</details>

## Projection detail header on phones

On phones a long status stays readable: the badge moves into the page body.

<details>
<summary>Details of the phone header</summary>

On a narrow viewport the status badge of a projectionDetail header moves from the title row into the page body, so a long status stays fully readable, and the header keeps the edit pencil as an icon.

</details>

## Drawer row actions

Open a small form in a side panel without leaving the list.

```ts illustration {2}
rowActions: [
  { kind: "drawer", id: "adjust-rent", label: "tenancy.actions.adjust-rent", screen: "adjust-rent", params: { pick: ["id"] } },
],
```

<details>
<summary>Closing, phones, prefill and where drawers work</summary>

A row action with `kind: "drawer"` opens an `actionForm` of the same feature in a flush drawer (480px, right edge). The list or detail behind it stays mounted and refreshes after a successful submit.

```ts illustration
rowActions: [
  {
    kind: "drawer",
    id: "adjust-rent",
    label: "tenancy.actions.adjust-rent",
    screen: "adjust-rent", // actionForm id
    params: { pick: ["id"] },
  },
],
```

- Closing with unsaved input (X, Escape, overlay click, Cancel) asks "Discard changes?" first. "Keep editing" is the default focus. After a successful submit nothing is asked, so input is never lost silently.
- Below `sm` the drawer is a bottom sheet (at most 90% of the viewport height).
- The drawer body scrolls, header and footer stay fixed. Long forms stay pages: use a `navigate` row action and an `entityEdit` screen.
- `kind: "drawer"` is also available on related list row actions and on toolbar actions. Without `kind: "drawer"`, actions behave as before.
- Each field of the form is prefilled from the row through `params` (`pick`, `map`) when the field names match.

</details>

## Client action row actions

A row button that runs a function in the browser.

```ts illustration {2}
rowActions: [
  { kind: "clientAction", id: "send-reset", label: "auth.actions.send-reset", action: "auth-email-password:request-password-reset" },
],
```

<details>
<summary>Full example, return value and errors</summary>

A row action with `kind: "clientAction"` runs a function from a client bundle instead of a write handler. The schema carries only the name; a client feature registers the function under `ClientFeatureDefinition.clientActions`.

```ts illustration
rowActions: [
  {
    kind: "clientAction",
    id: "send-reset",
    label: "auth.actions.send-reset",
    action: "auth-email-password:request-password-reset",
    payload: { pick: ["email"] },
    successMessage: "auth.actions.reset-sent",
  },
],
```

- The handler gets the payload (default `{ id: row.id }`) and returns `{ ok: true }` or `{ ok: false, message }` (an i18n key). Success shows a toast with `successMessage` (default "Done.") and refetches; a failure shows an error toast with the message.
- A handler that throws, or a name no client feature registered, shows a generic error toast and logs the name to the console.
- `confirm`, `confirmLabel`, `style: "danger"`, `visible`, `icon` and `display` work as on a write handler. There is no `redirect` and no `rowClick`.
- Available on list, related list and record (header and section) actions, not on toolbar actions.

</details>

## Disabled actions with a reason

Tell users why a button is off.

```ts illustration {2}
disabled: { field: "status", eq: "blocked" },
disabledReason: "task-board.actions.delete-blocked",
```

The write handler still has to refuse the action.

<details>
<summary>Where the reason shows, rules and full example</summary>

Use `disabledReason` when a row, header or section action (any `RowAction`) is disabled by a rule the user can fix or should understand. It is an i18n key shown as tooltip and accessible description while the action is disabled. In the row menu the reason also shows as a muted line under the label; an inline button shows it as tooltip only.

```ts illustration
rowActions: [
  {
    id: "delete",
    label: "task-board.actions.delete",
    handler: "task-board:write:task:delete",
    disabled: { field: "status", eq: "blocked" },
    disabledReason: "task-board.actions.delete-blocked",
  },
],
```

- `disabledReason` is only valid together with `disabled`. Boot fails otherwise.
- The reason is display only. The write handler still has to refuse the action.
- A custom native `DataTable` primitive has to render `DataTableRowAction.disabledReason` itself.

See the [list table options recipe](/en/samples/recipes-list-table-options/).

</details>

## Type to confirm

Make users type a word before a delete that is hard to undo.

```ts illustration {2}
confirm: "task-board.actions.delete-confirm",
typeToConfirm: { field: "title" }, // the user types the row's title
```

<details>
<summary>Full example, bulk and toolbar actions, boot checks</summary>

Add `typeToConfirm` to an action that already has `confirm` when the action is hard to undo and a misclick must not be enough. The dialog shows an input, and the confirm button stays locked until the input matches exactly. If the expected text is empty (for `{ field }`: the row's field is empty), the confirm button stays locked, so that row cannot be confirmed through the dialog.

```ts illustration
rowActions: [
  {
    id: "delete",
    label: "task-board.actions.delete",
    handler: "task-board:write:task:delete",
    style: "danger",
    confirm: "task-board.actions.delete-confirm",
    typeToConfirm: { field: "title" }, // the user types the row's title
  },
],
toolbarActions: [
  { /* ... */ confirm: "task-board.actions.purge-confirm", typeToConfirm: { value: "DELETE" } },
],
```

- `typeToConfirm` needs `confirm`. Boot fails otherwise.
- Row actions take `{ field }` (the row's value of that field) or `{ value }`. Toolbar and bulk actions take only `{ value }`, because there is no single row.
- A bulk action does not take over its row action's `typeToConfirm`. Boot fails when a bulk action points at a row action with `typeToConfirm` and sets none itself; set `confirm` and `bulkActions[].typeToConfirm: { value }` on the bulk action.
- A bulk action that opens a form (`screen`) has no confirm dialog; boot fails if it sets `typeToConfirm`.
- The same checks apply to section actions: actions of a relatedList (`rowActions`, `toolbarActions`), `actions` of a section and actions on a field. `typeToConfirm` without `confirm` and `disabledReason` without `disabled` fail at boot, and `toolbarActions` of a relatedList reject `{ field }`.
- A custom native primitive has to render `DataTableRowAction.typeToConfirm` and `DialogProps.typeToConfirm` itself.

See the [list table options recipe](/en/samples/recipes-list-table-options/).

</details>

## Declarative props

Labels, icons, badges and many small options.

<details>
<summary>Every prop with its screen type and purpose</summary>

| Prop | On | Purpose |
|---|---|---|
| `createLabel` | entityList, projectionList | i18n key for the create button (default `kumiko.actions.create`) |
| `searchPlaceholder` | entityList, projectionList | i18n key for the search placeholder |
| `optionTones` | select field | `{ [value]: "ok" \| "warn" \| "bad" \| "neutral" }`, shown as toned badge |
| `optionIcons` | select field | `{ [value]: NavIconKey }`, an icon per option; every key must be one of `options`. Native shells only, the web ignores it |
| `cardTitle` | list column (entityList, projectionList) | `true` makes the column the title of the phone card instead of the first non-hint column. At most one per list, not with `hideOnNarrow`. Web and native shells both follow it |
| `cardTime` | list column (entityList, projectionList) | `true` marks the column that holds the time of the row. Native shells draw it as the card's time; the column stays among the card's meta lines, so the web card does not change. At most one per list, not with `hideOnNarrow`. Without it the first timestamp, date or relative-time column is used |
| `intent` | row, toolbar and bulk actions | `"create"`, `"complete"`, `"destructive"` or `"neutral"`. Native shells use it for placement and colour. Without it `resolveActionIntent` derives it from `style: "danger"` or the action id. `style: "danger"` together with another intent fails at boot. The web ignores it |
| `iconKey` | dashboard stat panel | `NavIconKey` shown by native shells; `icon` stays the web component. The web ignores it |
| `home` | nav entry | `true` marks the nav entry whose screen a native shell opens first; it needs a `screen`. Without one the shell falls back to its own default. The web ignores it |
| `recordTitleField` | entityEdit | field of the loaded record shown as record crumb: "list > record > screen title" (edit mode only) |
| `recordTitleField` | projectionDetail | query output field that titles the page header (breadcrumb "list > record"); rejected together with `header` |
| `pageHelp` | entityList, projectionDetail, relatedList section | `{ sections }`: a button labelled *Explanations* (icon only below `sm`) in the shell header, left of the assistant button, opens a drawer with one card per section. A `{ kind: "status", field, entity?, title? }` section shows the badge (label and tone) and a sentence for every option of that select field; the card heading is `title` (i18n key), else the tab title of a relatedList section, else the screen title. The sentence is the i18n key `<option label key>:help`, e.g. `rental:entity:lease:field:status:option:active:help`. A `{ kind: "text", title, text }` section shows free text (both i18n keys). `entity` is required on a projectionDetail and defaults to the screen entity on an entityList and to the section `entity` on a relatedList. A relatedList renders no button: its sections join the help of the projectionDetail around them, after the screen's own, so tabs share one help. `entity` may be `<feature>:<entity>` for an entity of another feature; labels and `:help` texts then belong to that feature. Boot rules (an unknown feature or entity is an error) `page-help/status-field-invalid` and `page-help/option-help-missing`; `page-help/unsupported-site` rejects a `pageHelp` on a relatedList of an entityEdit, which no screen renders |
| `statusTones` | projectionDetail | same for the `status` field of the header badge, or for `header.statusToneField` when the badge text carries more than the state |
| `statusEdit` | projectionDetail | `header.statusEdit: { entity, handler, field?, when? }`: the status badge becomes a choice of the options of that select field, like a relatedList column `edit`. The handler receives `{ id, <field> }` (`field` defaults to `header.status`), then the page reloads; a CRUD `:update` expects `{ id, version, changes }` and fails boot, for a column `edit` too. Roles that cannot run the handler see the plain badge |
| `statusFormat` | projectionDetail | `FormatSpec` for the header badge text (typically `enumOption` with `keyPrefix`); tones keep resolving on the raw value. Defaults to the layout renderer of the `status` field when that is `enumOption` or `i18nText` |
| `subtitle` | projectionDetail | `header.subtitle`: a query output field, or a list of parts (field name or `{ field, navigate? }`) shown as one line under the title |
| `valueType` | relatedList column | `number`, `decimal`, `bigInt` or `money`: right-aligned tabular column and header |
| `hideOnNarrow` | list column | leaves the column out of the card layout below `md`; a card draws at most 3 other meta columns (one row each), more is a boot error |
| `description` | relatedList section | i18n key for the hint in the tab toolbar |
| `itemNoun` | relatedList section | i18n key with plural forms for the footer count |
| `summary` | actionForm | `{ title, subtitle? }` context box; `{name}` placeholders come from the drawer prefill |
| `facets` | entityList | `{ [field]: { display?: "select" \| "chips", showCounts?, hideEmpty?, extraOptions? } \| false }`; `false` hides the control |
| `defaultFilters` | entityList | `{ [field]: string[] \| boolean }`, initial filter; the URL wins |
| `rowActionMode` | entityList, projectionList, relatedList | `"adaptive"` (default) or `"inline"` |
| `display` | row action | `"button" \| "link" \| "icon"`; the action stays inline next to the kebab |
| `title`, `subtitle` | drawer action | i18n keys; `{param}` comes from the row prefill; `title` replaces `label` as the drawer title |
| `description` | entityList, projectionList | i18n key for the hint under the list title (also shown when the list is searchable) |
| `primaryAction` | projectionDetail | id of a header record action that renders as the filled primary button; the others stay secondary. The boot validator rejects an id that is not a header action |
| `emptyState` | entityList, projectionList | `{ title, description?, action? }` shown when the list has no rows; `action` is a record action that runs against an empty record and needs a resolvable icon. A search or filter with no match shows a "no entries match" text instead |
| `notice` | entityList, projectionList | `{ text, tone?: "info" \| "warn", link?: { label, screen, params? } }`: a full-width note above the table, on web and native; `link.screen` must be a registered screen (boot checks it) |
| `span` | edit field | in a flow layout `span` gives the field a full row |
| `submit: false` | edit field | shown and validated, but not in the written payload |
| `footerActions` | actionForm | extra footer buttons: `{ id, label, icon?, variant?, patch }` |
| `successLinks` | actionForm | links in the success box after a submit: `{ screen, idFrom, label }[]`, exclusive with `redirect` |
| `successItems` | actionForm | one hint per entry of a payload array after a submit: `{ field, link? }`; an entry is `{ label, ... }` and `link` reads `idFrom`/`params` from it; the hints replace the generic text, exclusive with `redirect` |
| `resetOnSuccess` | actionForm | `true` resets the form to its initial values after a successful submit |
| `placeholder` | edit field | i18n key for the empty-input hint of single-line text, number and textarea fields |
| `prefix`, `suffix` | edit field | text before or after a single-line text or number input: an i18n key (literal as fallback) or `{ field }` for the live value of another form field |
| `fillAction` | edit field | button beside a single-line text, number or date input: `{ label, query, field, params?, visible? }` runs `query` with the form values picked by `params` and writes `result[field]` into the field |
| `load` | actionForm | `{ query, idParam?, singleton? }` loads the initial values from a query keyed by the record id (route id, else the clicked row's `id`); URL search params never seed the form. `singleton: true` sends no id, so the query picks the tenant's single row (like projectionDetail `singleton`); it excludes `idParam`, and the boot validator rejects a query that requires input |
| `rowClick` | row action | `true` on a `navigate` or `drawer` action makes a click on the row body fire it; at most one per list, rejected on projectionDetail header actions |
| `optional` | navigate row action | `true`: a `screen` target that is not mounted does not fail boot, and the action is left out of the client schema |
| `submitPrefilled` | actionForm, secretMint | `true` enables submit without edits, so values seeded from navigate `params` count as intent |
| `table.grouping`, `rowTone` | relatedList | server-side row groups and a row tint rule |
| `subtitle` | wizard section | line under the step title in the rail |
| `wizard.aside` | entityEdit layout | `{ upNext: true }` adds an "up next" box |
| `titleTemplate` | entityEdit | title key with `{field}` placeholders from the form values |

</details>

## fillHeight

Lists, forms and detail pages fill the screen: the body scrolls, the pager or save bar stays at the bottom.

```ts illustration
fillHeight: false, // the whole page scrolls
```

<details>
<summary>Defaults, shells and the footer on phones</summary>

Declarative screens fill the height of the shell content. The body (table, form sections, tab content) scrolls inside; the toolbar stays on top and the pager or action bar stays pinned at the bottom. A list with 3 rows and one with 300 rows show the pager at the same position.

- `fillHeight` defaults to `true` on `entityList`, `projectionList`, `projectionDetail`, `entityEdit` (including wizards) and `actionForm`.
- `fillHeight: false` restores page scrolling: the table grows with its rows, the pager sits below the last row, the form footer stays in the flow.
- Custom screens and direct `DataTable` or `Form` usage are unchanged. The default is applied on screen level, not in the primitives.
- Without a shell (or with `fill={false}` on the shell) the screen falls back to its content height.
- Below `sm` the pinned form and wizard footer is always one 56px row and never wraps. Back (`FOOTER_ACTION_ROLE_PROP: "back"`) shows as an icon button on the left. The primary action (`FOOTER_ACTION_ROLE_PROP: "primary"`, else the last submit button) fills the rest on one truncated line, with `NARROW_LABEL_PROP` as an optional shorter label (the wizard shows plain "Next"). Every other action moves into a "…" popover. The "…" button shows only while one of those actions is enabled, and a dot on it replaces the unsaved-changes text. From `sm` up the footer is unchanged.

</details>

## Dimensions

The sizes of header, toolbar, rows and footers.

<details>
<summary>Size table</summary>

| Element | Size |
|---|---|
| Shell header | 56px |
| List toolbar | 52px (search 300x32) |
| Table head | 36px |
| Table row | 40px |
| Controls | 32px to 36px |
| Controls below `md` | at least 44px |
| Pager and list footer | 44px (60px below `md`, buttons 44x44) |
| Form and wizard footer | 56px |
| Drawer header, footer | 56px, 64px |

Row actions in tables are the exception to the 44px rule (28px kebab on desktop).

</details>

## PageHeader slot

Status and buttons of a screen sit in the header of the app.

<details>
<summary>What goes where</summary>

The shell header hosts the breadcrumb (the last crumb is the `h1`) and two slots: status after the title and actions on the right. The optional `PageHeader` primitive (`{ status?, actions? }`) portals into them. Lists put the create button there, details put the status badge and the header actions there (first action a button, the rest in a kebab). Without a shell slot, callers keep their previous placement (create button in the toolbar, header card on details).

`PageHeaderProps` also carries `title` (overrides the last crumb), `recordTitle` (extra crumb before the last one) and `overflowItems` (`ActionMenuItemSpec[]`).

</details>

### Phone width

On phones the title comes first and extra buttons move into a "…" menu.

<details>
<summary>The menu, end-to-end tests and custom screens</summary>

At phone width the shell header gives the title priority: the declarative screens keep their primary action as an icon button and move the rest into the shell's "…" menu (`data-testid="shell-header-overflow-trigger"`). The menu is a right-aligned dropdown with labelled rows (`role="menu"`, arrow-key navigation), and the app header controls inside it stack vertically. A list whose primary toolbar action has no `onCreate` (a navigate or drawer action) also gets that action as the header icon button on phones. E2E tests on mobile open that menu before they click a secondary header action.

Below 768 px the whole `[data-kumiko-layout="header-actions"]` container is hidden inside the closed "…" menu, so its controls are not reachable until the menu is open. E2E settled checks after login should wait for `[data-kumiko-layout="shell-header"]` instead, and open header actions through `shell-header-overflow-trigger`. An `ActionMenuItemSpec` can set `testId` to give its menu entry a stable `data-testid` (default `shell-header-overflow-item-<id>` in the header menu, `<trigger testId>-item-<id>` in row menus).

A custom screen that renders its own `PageHeader` decides the split itself. `usePageHeaderCompact()` from `@cosmicdrift/kumiko-renderer` is `true` while a shell with page header slots renders at phone width. The shell shows `overflowItems` only in that state and ignores them on desktop, so the screen branches:

```tsx illustration
const compact = usePageHeaderCompact();
<PageHeader
  actions={compact ? primaryIconButton : allButtons}
  {...(compact && { overflowItems: secondaryMenuItems })}
/>
```

The slot holds one `overflowItems` list per page; the last `PageHeader` that sets it wins. On a projectionDetail the framework header actions already own that list, so a `slots.header` component puts its own controls in the header content instead of `overflowItems`.

</details>

## Gates, fallbacks and parent values

Show a button or screen only when a query allows it.

```ts illustration {1}
visibleWhen: { query: "apps:query:app-access", field: "allowed", eq: true, idParam: "appId" },
fallback: { forbidden: "upgrade-plan", notFound: "app-list" },
```

<details>
<summary>Toolbar and screen gates, fallbacks, dashboard panels and drawer redirects</summary>

These options let a declarative screen cover cases that used to need a custom screen.

**Toolbar `visibleWhen`.** A toolbar action of an entityList or projectionList shows only while a query matches. The button stays hidden while the query loads and when it fails. Buttons that gate on the same query share one request. Boot checks the query, its output field and that it needs no input; relatedList toolbar actions reject `visibleWhen`.

```ts illustration
toolbarActions: [
  {
    kind: "navigate", id: "new-app", label: "apps.action.create", style: "primary", screen: "app-create",
    visibleWhen: { query: "billing:query:plan-limits", field: "canCreateApp", eq: true },
  },
],
```

**Screen `visibleWhen` with the route id.** On a projectionDetail, `visibleWhen.idParam` passes the route id to the gate query under that key, so the query can check the record itself. A 403 from the gate, for example after a downgrade, shows the fallback instead of the screen.

**Fallback by reason.** A screen-level `fallback` is a screen id or a map. `forbidden` is a 403 and `notFound` a 404 from the gate query, `hidden` an unmet condition and `error` any other failure. A reason without an entry shows a default notice; `error` shows a banner with a retry button.

```ts illustration
visibleWhen: { query: "apps:query:app-access", field: "allowed", eq: true, idParam: "appId" },
fallback: { forbidden: "upgrade-plan", notFound: "app-list" },
```

**projectionDetail as a dashboard panel.** A `screen` panel, or its `fallback`, may point at a projectionDetail. The host dashboard needs a `record` binding; its id becomes the entityId of the embedded screen. Header, fields and the detail query render inline in the tile.

**Custom panel `params`.** A `custom` panel takes static `params`, laid over the screen's filter params (the panel wins on a name clash). The cap-overview `CapCardsPanel` reads `params.capKeys` to show only some caps, with a "left" line per card and a link to the full usage screen:

```ts illustration
{ kind: "custom", id: "app-limits", component: { react: { __component: CAP_CARDS_PANEL_COMPONENT } }, params: { capKeys: ["apps", "seats"] } }
```

**Parent values in relatedList toolbar actions.** `drawer` and `writeHandler` toolbar actions of a relatedList take `params` as `{ pick: [...] }` or `{ map: { target: source } }`, read from the parent record. A drawer gets them as prefill; a writeHandler merges them over its static `payload`, and the extracted values win. Without a parent record the action stays hidden.

**Drawer redirect.** A drawer-hosted actionForm follows its `redirect` after a successful submit: the drawer closes, the host refetches, then the app navigates. A redirect to the screen the drawer sits on does not navigate, so filters and scroll position stay.

</details>

<details>
<summary>Live queries, shared answers for public pages and option tones</summary>

**Live queries.** `useQuery({ live: true })` and InfinityList also refetch on signals for every entity the query handler lists in `liveEntities`, so a query that reads a second entity stays live without a name under that entity.

**Shared answers for public pages.** A query with `sharedAnswer: true` is computed once per change and server process, as the anonymous user of the tenant with payload `{}`, and pushed to every connection that opened `/api/sse?answers=<query>[,<query>]` (at most 5, refused with 400 otherwise). The frame is named `answer:<query>` and carries `{ query, data }`; without `data` (failure, more than 5 s, larger than 512 KB) the browser fetches the query itself. The normal entity signals keep coming. Set the option only when nothing in the answer is personal or depends on the visitor (locale, IP, cookies, role), because signed-in connections receive the anonymous answer too. Boot refuses a handler that is not anonymously callable, is `dispatchOnly`, rejects `{}`, names no `liveEntities` or `liveSources`, or has a `rateLimit` other than per `ip` or `ip+handler`; the computation has no client IP, so those limits neither refuse it nor count against a visitor.

**Option tones.** `critical` and `accent` join `ok`, `warn`, `bad` and `neutral` for `optionTones`, enumOption tones, `rowTone` and `header.statusTones`. Use `accent` for an informative state such as "Ready".

</details>

## Timeline screen

Plan entries on a time axis, one query per lane.

```ts illustration {4}
r.screen({
  id: "schedule",
  type: "timeline",
  lanes: [{ id: "seasons", label: "broadcast.lane.seasons", query: "broadcast:query:plan:seasons" }],
});
```

<details>
<summary>Full example, rows, lanes, actions and boot checks</summary>

A `timeline` screen draws lanes on a time axis, one query per lane. Use it for a plan such as a broadcast schedule, where entries run over days or weeks and may overlap.

```ts illustration
r.screen({
  id: "schedule",
  type: "timeline",
  defaultView: "quarter", // "month" | "quarter" | "year", default quarter
  lanes: [{ id: "seasons", label: "broadcast.lane.seasons", query: "broadcast:query:plan:seasons", tone: "accent" }],
  filter: { payloadKey: "market", label: "broadcast.filter.market", options: [{ value: "de", label: "broadcast.market.de" }] },
});
```

- A lane query gets `{ from, to }` as ISO dates (`to` is the last visible day) plus the filter value under `filter.payloadKey` once one is picked. It answers `{ rows: [{ id, start, end?, title, subtitle?, kind: "bar" | "gap" | "flag", tone?, screen? }] }`. The renderer validates each answer once; a lane that breaks the contract shows an error.
- A row without `end` is a flag. `gap` is drawn dashed. A date-only `end` counts through the end of that day.
- Overlapping rows of one lane stack into extra rows.
- The header has Back, Today, Next and a Month, Quarter, Year switch. The first click on a lane chip shows only that lane; further clicks add or remove lanes. The "All lanes" chip shows every lane again. The year view shows all twelve months without sideways scrolling.
- A row with `screen` opens that screen with the row `id` as record id, like a list row click.
- `label` and the filter labels are translation keys; there is no `title`, the nav label comes from `screen:<id>.title`.
- A lane takes `icon` (a nav icon key shown before the lane name) and `views` (the views the lane and its chip appear in; default all). `tone` is the default tone of its entries, an entry's own `tone` wins.
- A lane row may also set `entityId` (target id of `screen`, default `id`), `params` (search parameters of the target, for example `{ tab: "episodes" }`) and `clientAction: { action, payload? }`. A click runs the registered client action without a success toast, or opens `screen`. `clientAction` wins when both are set.
- The quarter view is a rolling window of 17 weeks that starts on the Monday before this week and pages by 13 weeks. Bars too narrow for their text show the title beside them. `filter.allLabel` renames the chip that clears the filter (default `kumiko.timeline.filter.all`).
- `panels` is a list of `stat-group` panels, the same type as on a dashboard. They render as cards below the lanes, and their queries get the same `{ from, to, filter }` payload as the lanes.
- `actions` is a list of row actions (`navigate`, `writeHandler`, `clientAction`; no drawer, no `rowClick`) shown as buttons in the screen header. They run on an empty row. With `actionsRecordQuery` (a qualified query that gets the lane payload), its answer is the row the actions read their payload, params and gates from, and the buttons stay disabled while it loads.
- Boot fails (`timeline/*` rules in `screens-kind-rules.ts`) on empty `lanes`, a duplicate lane id, an unregistered lane query, a `filter` without `payloadKey` or options, a `payloadKey` of `from` or `to`, an empty or duplicate option value, a duplicate panel id, or `actionsRecordQuery` without `actions`.

Example: `samples/recipes/timeline-screen`.

</details>
