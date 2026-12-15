# List table options

Opt-in table behaviour for entity, projection and related lists. A list without
the `table` block renders and behaves as before.

## What it shows

- `table.rememberState`: search, sort, page size, facets and date range survive
  leaving and re-entering the list within the browser session.
- `table.resetAll`: one button resets everything that differs from the defaults.
- `table.columnPicker`: the view menu lets the user hide and reorder columns;
  `hidden: true` on a column starts it hidden. The hidden `plannedMonth` column is a
  text field with `format: "month"`: it stores `YYYY-MM` and the list shows it as
  month and year in the user's locale ("Juni 2026"). A query column without field
  metadata gets the same with `renderer: { format: "month" }`.
- `table.density`: row density default and an optional user choice.
- `table.pinning`: the user pins columns left or right in the view menu;
  `pinned: "left"` on a column starts it pinned.
- `table.resizing`: columns can be resized (table-layout fixed); `width` and
  `minWidth` on a column are start values in px.
- `table.keyboardNavigation`: rows are one tab stop, arrow keys move between rows,
  Space selects the focused row.
- `table.export`: an Export button downloads the whole filtered list as an XLSX
  file; `maxRows` lowers the default limit of 10000 rows.
  Reference columns export their label and timestamps use the browser time zone.
- Native-shell hints, ignored by the web except `cardTitle`: `optionIcons` on the `status` select (a symbol per option),
  `cardTitle` on `title` (names the phone card's title), `cardTime` on `lastUpdate` (marks the row's time; the column stays a meta line,
  so the web card is unchanged) and `intent` on the delete row action and the "Set status" bulk action
  (`create`, `complete`, `destructive` or `neutral`; without it the id and `style` decide).
- `rowActions[].inMenu: false` on the row-click "Open" action: it runs on a row click without adding a menu entry (`true` would keep it in the menu as well).
- `confirmTitle` on the delete row action: the heading of the confirm dialog; a `{ key, params }` form fills placeholders from the row (here the task title).
- `concealed: true` on the `estimateHours` column: the cell shows the value muted with a lock icon.
- `disabled` plus `disabledReason` on the delete row action: a blocked task keeps its
  Delete menu entry, locked, with the reason (an i18n key) as tooltip and a muted line under the label.
  An inline button shows the reason as tooltip only.
  `disabledReason` is only valid together with `disabled`; boot fails otherwise.
- `typeToConfirm` on the same action: `{ field: "title" }` unlocks the confirm button once
  the user types that row's title exactly, `{ value: "DELETE" }` asks for a fixed word.
  It needs `confirm`, boot fails without it. Toolbar and bulk actions accept only
  `{ value }`, since they have no single row. If the expected text is empty (for `{ field }`:
  a row whose field is empty), the confirm button stays locked and that row cannot be deleted through the dialog.
- `trash: {}` on the entity list: a "Trash" chip lists deleted rows and
  the row action becomes "Restore". The entity needs `softDelete: true` and a registered
  `task-board:write:task:restore` handler, which `r.crud` provides. The trash view shows
  "Permanently deleted after N days" with the tenant's soft-delete period
  (`soft-delete:config:grace-days`, default 30), which the framework's cleanup job enforces.
- Boolean columns with `trueTone`/`falseTone` draw a status pill (the workload `parked` column).
- `bulkActions`: row checkboxes and a selection bar. "Delete" runs the delete
  row action once per selected row (done tasks are skipped). It does not take over the row
  action's `typeToConfirm`, so boot fails when a bulk action points at a row action with `typeToConfirm` and sets
  none itself: set `confirm` and `bulkActions[].typeToConfirm: { value }` on the bulk action (the recipe uses `"DELETE"`).
  A bulk action that opens a form (`screen`) takes no `typeToConfirm`; boot fails if it sets one. "Set status" opens
  an actionForm once for the whole selection. Its `taskIds` field is a
  `multiSelect` with `display: "count"`, and the `task:set-status` handler
  updates every id in one write, bounded by `.max(MAX_BULK_SELECTION)` and
  reading each id through the tenant-scoped executor. `labelEntity: "task"` lets the form's
  `status` and `note` fields reuse the task entity's label and option texts instead of
  separate `__action-form__` keys. The form has a `preview`:
  the `task:set-status-preview` query returns the affected tasks with old and
  new status from the same plan function the handler applies. A preview list
  column with `type: "file"` shows a FileRef id as file name and download link.
- `submitThrough`: a screen can open the form with
  `useNavigateWithInitialValues(screen, values, { submitThrough: { handler:
  "task-board:write:task:set-status-via", wrap: { via: "inbox" }, valuesKey:
  "values" } })`. The submit then goes to `task:set-status-via` as
  `{ via, values }`; that handler calls `task:set-status` through
  `ctx.dispatch.write` and returns its data unchanged plus `via`, because the
  form reads its redirect and success facts from the response.
- `notice` on the workload list: a full-width note above the table; its `link.params: { status: "blocked" }` is named like the status filter of `task-list`, so the link opens that list already filtered (the user can remove the chip).
- `fileInput` on the `csv` text field of the `task-import` form: the user chooses or drops a UTF-8 file (web only; native offers the picker); the handler answers `downloads` with the refused rows, shown as a save button (web only).
- `table.grouping`: the server groups the list by status; each header shows the
  group's count and estimate sum, "done" starts collapsed and the view menu
  offers grouping by priority or none.
- `table.totals`: a footer row with the estimate sum over the filtered list.
- `facets.estimateHours: { display: "range" }`: from/to inputs for a number field.
- `mutedRowField: "parked"`: a parked task is drawn entirely in the muted colour.
- `toolbarSort: true`: the desktop "Sorted by" select in the filter row (opt-in).
- Column options: `ellipsis` (one truncated line), `multiline` (line breaks stay),
  `tone: "muted"`, `cardAbove` (phone card line above the title), `hideWhenDocked`,
  `emptyPlaceholder` (`false` keeps the cell blank, a string shows muted text),
  `cardBadge` (phone-card pill), `dateOnlyAfterDays` on a timestamp column,
  `pillField` / `pillToneField` (a second pill beside the cell value).
- Row action `display: "text"`: muted text without a button, shown for done tasks.
- `hideCountFooter` is not set here: no screen declaration reaches it (relatedList sets it itself).
- The same block on a `projectionList`, and `task:workload`, a hand-written list
  query that keeps grouping and totals by accepting `aggregate`
  (`entityListSchema`) and answering it with `answerListAggregate`. The status column of the
  workload list names its select field with `optionsOf: "task-board:task.status"`, and boot
  rejects a field that does not exist.

## Source

Feature entry point: `src/feature.ts`; the task entity lives in `src/schema/task-entity.ts`.

## Tests

```bash
cd samples/recipes/list-table-options
bun test
```

The test boots the feature through the boot validator and checks that a
misspelled key, a hidden column without the picker, an unknown density, a pinned column
without `pinning`, a width without `resizing` and a bulk action on a navigate
row action, a form bulk action whose `idsField` is no count list and a preview over an unknown query or field are rejected.
`workload.integration.test.ts` runs the hand-written query over HTTP and checks
the grouped sums and the filtered total, the preview query, and the handler's unknown-id and over-cap rejections.

- `linkPrefillFields` and `successFacts` with `valueIsI18nKey`: the `task-status-link`
  form lets a plain link (`?status=done`) fill `status` and nothing else; a name that is not a
  form field fails boot (`form/link-prefill-unknown-field`). Its success box shows the
  `statusKey` the handler returns as a translated text instead of the raw key.
