---
status: reference
verified: 2026-12-12
evidence: "packages/server-runtime/src/list-defaults.ts (listDefaults); packages/framework/src/engine/boot-validator/list-defaults.ts; packages/renderer/src/web/primitives/lightbox.tsx (actions); packages/renderer/src/web/app/nav.tsx (searchParams); kumiko-framework#3570 (chart axes and height, ModeSwitch pill, LanguageSwitcher chip, useQuery concurrency); d5b87a19e (Lightbox paging); packages/renderer/src/hooks/use-query.ts; packages/renderer/src/web/widgets/charts.tsx; packages/renderer/src/web/widgets/mode-switch.tsx; packages/renderer/src/web/layout/language-switcher.tsx; packages/renderer/src/primitives.tsx; packages/types/src/screen-list-table.ts; packages/renderer/src/web/primitives/data-table/; packages/renderer/src/web/app/session-list-state-store.ts; packages/types/src/screen-list-bulk.ts; packages/renderer/src/app/list-bulk-actions.ts; packages/renderer/src/hooks/use-bulk-run.ts; samples/recipes/list-table-options; packages/framework/src/api/routes.ts (query-batch)"
---

# Renderer widget options

Options of a few renderer hooks and widgets that are easy to miss because the defaults work without them.

## `useQuery`: `concurrency`

`useQuery(type, payload, { concurrency })` caps how many `dispatcher.query` calls of the same query name run at once under one `DispatcherProvider`. Further requests wait in line and `loading` stays `true` while they wait. A hook that unmounts, or refetches while still queued, leaves the line without taking a slot. Use it for a list of rows that each load their own detail query, so one screen does not fire fifty requests at once.

- Unset, `NaN`, infinite or below 1: no cap.
- A fractional value is floored.
- Hooks that share a query name should pass the same limit.
- Outside a `DispatcherProvider` there are no pools and the option does nothing.

```ts
const stats = useQuery<RowStats>("metrics:query:row-stats", { rowId }, { concurrency: 4 });
```

## `useQuery`: `batch`

`useQuery(type, payload, { batch: true })` sends the query together with the other `batch: true` queries of the same moment as one `POST /api/query-batch` instead of one request each. Use it for many small queries side by side, for example the counters of a menu. Each query is authorised on its own, as if it had gone through `POST /api/query`, and an error stays in its own answer: it does not fail the others. The live signal is unchanged, still the one SSE connection; a signal refetches the queries again as one batch.

- One request carries at most 50 queries (`QUERY_BATCH_MAX_SIZE` from `@cosmicdrift/kumiko-types/query-batch`); a longer list is split into several requests.
- The server runs at most four of the queries of one request at the same time.
- Unset or `false`: one request per query, as before.

```ts
const open = useQuery<{ total: number }>("tasks:query:task:list", { limit: 1, totalCount: true }, { batch: true, live: true });
```

Wire shape: the body is `{ "queries": [{ "type", "payload" }, …] }` (1 to 50 entries, otherwise the whole request is a 400); the answer is `{ "results": [slot, …] }`, one slot per query in the same order. A slot is `{ "data": … }` on success; a failed query gives `{ "error": …, "httpStatus": 403 }`, the error as `POST /api/query` returns it plus the HTTP status that call would have had. A personal access token may use the route; each query is checked against its scope.

## `TimeseriesChart`: `height`, `yAxis`, `xAxis`

`TimeseriesChart` from `@cosmicdrift/kumiko-renderer/web` takes three layout options on top of `points`, `windowStartMs` and `windowEndMs`.

| Prop | Type | Effect |
|---|---|---|
| `height` | `number` | Chart height in px. Default is 64 (`h-16`). |
| `yAxis` | `{ ticks: number; format?: (value: number) => string }` | Gridlines and value labels in a left gutter. `ticks` counts the gridlines including the zero baseline (min 2, max 20). Tick values are rounded to 1, 2 or 5 times a power of ten, and the y scale reaches the top tick. `format` defaults to the plain number. |
| `xAxis` | `{ ticks: number; format: (atMs: number) => string }` | `ticks` evenly spaced time labels across the window (min 2, max 20). Replaces `axisLabels` when set. |

```tsx
<TimeseriesChart
  points={points}
  windowStartMs={windowStartMs}
  windowEndMs={windowEndMs}
  ariaLabel={t("metrics.latency")}
  height={160}
  yAxis={{ ticks: 4, format: (ms) => `${ms} ms` }}
  xAxis={{ ticks: 5, format: (atMs) => dayFormat.format(atMs) }}
/>
```

The x axis is time, not index: five minutes of data in a 30-day window draws a narrow strip at the right edge.

## `NumericLineChart`, `SignedBarChart`, `HistogramChart` and `DivergingBarChart`: numeric axes

These four charts from `@cosmicdrift/kumiko-renderer/web` cover numeric x axes (years, euros, correlations) that `TimeseriesChart` and `StackedBarChart` do not. They share the styling of `TimeseriesChart`: an SVG that scales to its box, axis labels in an HTML gutter, colors from the status theme tokens. `StackedAreaChart` and its types (`ChartSeries`, `ChartMarker`, `ChartLine`, `StackedAreaRanges`) are now exported from `/web` as well. Its tooltip shows exact `formatValue` amounts, its y axis has round steps (whole numbers for whole-number data), and a marker with `solid: true` draws an unbroken, heavier guide line with a solid legend swatch. With `markerLabels` and `markerLegend="legend"`, narrow containers show only the numbered marker list, not the legend entries too. `niceTicks(min, max, tickCount)` returns the round tick values the charts use.

### `NumericLineChart`

| Prop | Type | Effect |
|---|---|---|
| `series` | `{ key; label; points: { x; y }[]; dashed? }[]` | One line per series. |
| `xAxis` | `{ ticks: number; format?; domain?: { min; max } }` | `domain` defaults to the min and max of all x values. Ticks step by 1, 2 or 5 times a power of ten and `ticks` is an upper bound to aim for, so ask for 8 to get steps of five over 1..30 or 2026..2055. |
| `yAxis` | `{ ticks: number; format? }` | Ticks span `min(0, all y)` to `max(all y)`, rounded to 1, 2 or 5 times a power of ten. |
| `referenceLines` | `{ axis: "x" \| "y"; value; label?; dashed? }[]` | Lines such as a sale date or a threshold. |
| `colors` | `Record<string, string>` | Series key to CSS color. |
| `renderTooltip` | `(x: number) => ReactNode` | Box for the x value nearest to the pointer: on hover with a mouse, on tap on touch screens. |
| `ariaLabel`, `height`, `testId` | | `height` in px, default 192. |

```tsx
<NumericLineChart
  ariaLabel={t("wealth.chart")}
  series={[
    { key: "property", label: t("wealth.property"), points: propertyByYear },
    { key: "etf", label: t("wealth.etf"), points: etfByYear, dashed: true },
  ]}
  xAxis={{ ticks: 5, format: (year) => `${year} y` }}
  yAxis={{ ticks: 5, format: (eur) => euro.format(eur) }}
  referenceLines={[{ axis: "x", value: 10, label: t("wealth.sale"), dashed: true }]}
  renderTooltip={(year) => <YearTooltip year={year} />}
/>
```

### `SignedBarChart`

| Prop | Type | Effect |
|---|---|---|
| `buckets` | `{ x: number; values: Record<string, number> }[]` | One bar per bucket. Positive values stack up from the zero line in `series` order, negative values down. A value of 0 draws no segment. |
| `series` | `{ key; label }[]` | Stack order and legend. |
| `xAxis` | `{ format: (x: number) => string }` | Bucket label. |
| `yAxis` | `{ ticks: number; format? }` | The range comes from the largest positive and the smallest negative sum. |
| `referenceLines` | `{ value; label?; dashed? }[]` | Vertical line through the middle of the bar whose bucket has `x === value`; a value without a bucket is not drawn. |
| `colors`, `formatValue` | | `formatValue` fills the tooltip. |
| `ariaLabel`, `height`, `testId` | | |

```tsx
<SignedBarChart
  ariaLabel={t("cashflow.chart")}
  buckets={years.map((year) => ({ x: year, values: { subsidy: -costs[year], surplus: income[year] } }))}
  series={[{ key: "subsidy", label: t("cashflow.subsidy") }, { key: "surplus", label: t("cashflow.surplus") }]}
  xAxis={{ format: (year) => String(year) }}
  yAxis={{ ticks: 5 }}
  referenceLines={[{ value: saleYear, label: t("cashflow.sale"), dashed: true }]}
/>
```

Hovering a bar (tapping it on touch screens) opens a box with the bucket label and every series whose value is not 0.

### `HistogramChart`

| Prop | Type | Effect |
|---|---|---|
| `bins` | `{ id; start; end; count }[]` | Each bar spans `start` to `end` on the x axis. |
| `xAxis`, `yAxis` | `{ ticks: number; format? }` | The y ticks run from 0 to the largest count. |
| `referenceLines` | `{ value; label? }[]` | Vertical dashed lines, for example the breakeven. |
| `color`, `ariaLabel`, `height`, `testId` | | |

```tsx
<HistogramChart
  ariaLabel={t("result.distribution")}
  bins={bins}
  xAxis={{ ticks: 5, format: (eur) => euro.format(eur) }}
  yAxis={{ ticks: 4 }}
  referenceLines={[{ value: 0, label: t("result.breakeven") }]}
/>
```

### `DivergingBarChart`

| Prop | Type | Effect |
|---|---|---|
| `rows` | `{ key; label; value }[]` | Sorted by absolute value, largest first. The widest bar fills half of the track. |
| `formatValue` | `(value: number) => string` | Value text next to the bar. |
| `ariaLabel`, `testId` | | |

```tsx
<DivergingBarChart
  ariaLabel={t("drivers.chart")}
  rows={drivers.map((d) => ({ key: d.id, label: d.label, value: d.correlation }))}
  formatValue={(value) => value.toFixed(2)}
/>
```

## `ModeSwitch`: `variant` and `className`

`ModeSwitch` is a segmented control for mutually exclusive modes. `variant` is `"outline"` (default, bordered segments with a tinted active one) or `"pill"` (grey track with a raised active segment). `className` is merged into the root element, for width or margin.

```tsx
<ModeSwitch
  variant="pill"
  className="w-full sm:w-auto"
  value={mode}
  onChange={setMode}
  options={[
    { value: "day", label: t("range.day") },
    { value: "week", label: t("range.week"), count: 3 },
  ]}
/>
```

## Heading group, `DetailList`, `Banner`, `ModeSwitch` and `Composer`

- `Heading variant="group"` renders a 16px semibold section heading, smaller than the page heading.
- `DetailList` takes `valueWeight="normal"` to drop the value emphasis and `layout="sidebar"` to keep a narrow label column and a left-aligned value on one row, for side columns.
- `Banner` takes an optional leading `icon` (a nav icon key such as `"alert-triangle"`) and `parts: [{ text, strong? }]` rendered after `children`; `children` is optional.
- A `ModeSwitch` option can be `disabled` and carry `tone: "warning"`, which frames the whole switch to flag an open question.
- `TextareaField` takes a `placeholder`. `Composer` is a label-less chat textarea on the normal background with a text send button inside the frame: `value`, `onChange`, `onSubmit`, `placeholder`, `disabled`, `submitLabel` (the button text), `rows`. `docked` adds `sticky bottom-0 mt-auto`: in a full-height flex-column parent the composer sits at the bottom and stays visible while the thread scrolls (the parent must have a height).

## `ChoiceCards`, `SideBySideTable` and `Banner` options

All opt-in; the default look is unchanged.

- `ChoiceCards` takes `columns` (1 to 4, from `sm`; default 2), `variant="radio"` (radio indicator before the title instead of the check at the top right) and `label` (visible group label in the field-label style; names the radio group).
- `ModeSwitch` takes `segmentWidth="wide"` (minimum 80px per segment; default `"auto"`).
- `SideBySideTable` takes `rowHeaderTone="foreground"` (row headers in the text colour; default `"muted"`).
- `Banner` takes `actionsPlacement="below"` (actions under the text; default `"end"`, to the right).

## Wizard width and required marker

A wizard form column follows the screen's `layout.width` (`"3xl"`, `"4xl"`, `"full"`); without it the column is 640px wide. `layout.hideRequiredMarker` also applies to wizard steps. The step rail wraps long labels and subtitles instead of truncating them and shows no subtitle for the active step.

## `SectionNavLayout`: "On this page" layout for custom sections

`SectionNavLayout` is the layout block for custom or extension sections that need the same table of contents as a long form. `items` is `[{ id, title }]`; each section in `children` carries the matching `id`. With no items it renders only the column. `width` takes the form column widths (default `"4xl"`), `testId` sets the test id. The active entry is bold in the text colour with a dark marker (forms keep the primary colour; `FormSectionNav` takes `activeTone="foreground"` for the same look).

```tsx
<SectionNavLayout
  items={[
    { id: "basics", title: t("basics") },
    { id: "billing", title: t("billing") },
  ]}
>
  <section id="basics">...</section>
  <section id="billing">...</section>
</SectionNavLayout>
```

Stacked `projectionDetail` and `entityEdit` screens already get this list from the form renderer (at least three titled sections). Tabs mode shows one section at a time and has no list.

## Edit `layout`: `hideRequiredMarker`

`layout: { hideRequiredMarker: true }` on an `entityEdit`, `actionForm` or `projectionDetail` hides the asterisk after required field labels. Default shown.

## `projectionDetail` header actions: `showOnTabs`

With `layout.mode: "tabs"`, a header action takes `showOnTabs: ["<tab id>"]` and is shown only while one of those tabs is active. Without it the action shows on every tab. The boot validator rejects an empty list, an id that is no section, and `showOnTabs` without tabs mode.

## Wizard (`layout.mode: "wizard"`)

| Key | Effect |
|---|---|
| section `summaryField` | A completed step shows the value of this field of the section as its subtitle in the step rail. Without it the step shows its `subtitle` (a `description` is never used as a row line). |
| `wizard.aside.upNext` | The "Als Nächstes" card shows the next step's title with its `upNextHint`, else its `subtitle` (no fallback to `description`). |
| section / extension `upNextHint` | Text under the step title in the "Als Nächstes" card while the step before it is active; falls back to `subtitle`. |
| `wizard.aside.finishDescription` | On the last step the card shows the finish action with this text. |
| `wizard.saveAndCloseOnCreate` | Shows "Save and close" in create mode too, and on the last step next to the submit. Default off. |
| extension section `subtitle`, `description`, `summaryField` | Same rail texts as on a fields section. On an `actionForm`, `summaryField` and `wizard.submitDisabledWhen` may name any field of the screen's `fields`, which is how a wizard made only of extension steps reads its values. A `summaryField` that no fields section lists shows the raw form value without formatting, so point it at text or number fields only (a reference would show its id). |
| `wizard.submitDisabledWhen` | A field condition over the form values; while it holds, every submit button is disabled and a submit is blocked. UI-only: a client can still send the write, so enforce the rule in a validation hook. |

The intro text beside the rail follows the current step's `description` and falls back to `formSubtitle`; the same description above the fields is shown only below `lg`, where the rail is hidden (without a rail it stays in the section header). After a create, extension sections are saved with the id of the new entity. The boot validator rejects the options above outside wizard mode, a `summaryField` that the section does not declare, and a `submitDisabledWhen` field that no section declares.

## `LanguageSwitcher`: `variant="chip"`

`LanguageSwitcher` takes `variant: "default" | "chip"`. `chip` renders a compact monospace chip with the uppercase locale code in a border and ignores `icon`. The `aria-label` and `title` stay the translated label.

```tsx
<LanguageSwitcher variant="chip" locales={[{ code: "de", label: "Deutsch" }, { code: "en", label: "English" }]} />
```

## `Lightbox`: several images

The `Lightbox` primitive takes either one image or a browsable set. With a set the app owns the index.

```tsx
<Lightbox
  open={open}
  onOpenChange={setOpen}
  images={photos.map((p) => ({ src: p.url, alt: p.caption }))}
  index={index}
  onIndexChange={setIndex}
/>
```

Previous and next buttons, a `{current} / {total}` counter and the left and right arrow keys appear when there is more than one image. Navigation wraps at both ends. An `index` outside the set is clamped. The single-image form (`src`, `alt`) is unchanged and shows no controls. The labels come from `kumiko.lightbox.previous`, `kumiko.lightbox.next` and `kumiko.lightbox.position`.

`actions` takes nodes for the top-left corner, for example a download button. With a set, the app knows the shown image from its own `index`.

```tsx illustration
<Lightbox
  open={open}
  onOpenChange={setOpen}
  images={images}
  index={index}
  onIndexChange={setIndex}
  actions={<a href={images[index].src} download>{t("photo.download")}</a>}
/>
```

## `NavApi`: `searchParams`

`navigate`, `replace` and `hrefFor` take an optional second argument `{ searchParams }`. The params become the query of the target URL. Without the option the query is dropped as before, and navigating to the current path is a no-op. With it, the same path with a different query pushes a new history entry.

A list screen reads its facet filters from `<screenId>.f.<field>` with comma-joined values. `listFilterUrlKey(screenId, field)` from `@cosmicdrift/kumiko-renderer` builds that key, so a link can open a list with a filter set.

```tsx illustration
nav.navigate(
  { screenId: "campaign-list" },
  { searchParams: { [listFilterUrlKey("campaign-list", "status")]: "open" } },
);
```

## DataTable `table` block

An `entityList`, `projectionList` or `relatedList` section takes an optional `table` block. Without it the list still has keyboard navigation and the Reset button (see below); the keys in the table below are opt-in. The recipe `samples/recipes/list-table-options` boots a list with the full block.

```ts illustration
r.screen({
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title", "status", { field: "estimateHours", hidden: true }],
  table: {
    rememberState: true,
    columnPicker: true,
    density: { default: "comfortable", userChoice: true },
    pinning: true,
    resizing: true,
    export: { xlsx: true },
  },
});
```

| Key | Effect |
|---|---|
| `rememberState` | Keeps search, sort, page size, facets and date range for the browser session. |
| `columnPicker` | The view menu lets the user hide and reorder columns. |
| `density.default` | Row density on first visit, `"comfortable"` or `"compact"`. Default `"comfortable"`. |
| `density.userChoice` | Shows the density choice in the view menu. |
| `pinning` | The user pins columns left or right in the view menu. Columns may start pinned with `pinned: "left" \| "right"`. Pinned columns stay sticky while scrolling horizontally. |
| `resizing` | Switches the table to `table-layout: fixed`; the user drags or uses the arrow keys on the header edge. `width` and `minWidth` (px) on a column are start values. Widths stay between `minWidth` and 2000 px and are remembered per session, like the column choice and density, whether or not `rememberState` is on. |
| `compactHeader` | Renders the header row in 12px semibold. Default off. |
| `export.xlsx` | Shows an Export button that downloads the filtered list as an XLSX file. `entityList` and `projectionList` only. |
| `export.maxRows` | Row limit of one export, default 10000, hard cap 100000. |
| `grouping` | Groups the list on the server: `field`, optional `label`, `labels` and `collapsedWhen`, plus `userChoice` and `fields` for a "Group by" choice in the view menu. |
| `totals` | A footer row with `[{ field, kind }]` measures (`sum`, `avg`, `count`, `min`, `max`) over all rows that match the filters and search. |

`hidden: true` on a column starts it hidden. It needs `columnPicker`, otherwise the boot validator rejects the screen, and so does hiding every column. The boot validator also rejects unknown keys and wrong types in the block.

`ResultTable` takes the same `compactHeader` prop (12px semibold header, default off).

`pinning`, `resizing` and `compactHeader` are opt-in. Without `resizing` the table keeps its auto layout and the column widths follow the content. All three have no effect in the card layout below `md`. `pinned` needs `pinning`; `width` and `minWidth` need `resizing` and must be finite numbers greater than 0, with `minWidth` not above `width`. Otherwise the boot validator rejects the screen.

**URL against store.** The URL stays the source of truth. The remembered parameters are copied into the URL once, when the list opens without any list parameter. A link that carries parameters always wins, and the remembered state follows the new URL. The page number alone does not count as a deviation. A `relatedList` keeps its state in the component and under the key `<route screenId>#<section id or query>`.

**Keyboard.** Rows are one tab stop. ArrowUp and ArrowDown move, Home and End jump, Enter runs the row click. Space selects the focused row when the list has `bulkActions`.

**Reset.** The button appears only while search, sort, page size, facets or date range differ from the screen defaults. It clears the remembered list parameters. A list whose toolbar has no other content shows no reset button. Column and density choices stay; the view menu has its own "Reset view".

**View menu.** The icon button next to the toolbar actions opens columns (checkbox, drag handle and up/down buttons) and density. The last visible column cannot be hidden. Compact density sets the row height to 32 px and the cell padding to 4 px.

**Card layout.** Below the md breakpoint the list renders as cards. Column visibility applies there, the order does not, because the cards take title, status and meta columns from the column sequence of the screen. A card sort select and the compact density still apply.

![Task list with status chips, a priority facet and the Export button in the toolbar](/screenshots/tables/export.png)

**XLSX export.** The button sends the current search, sort and facets, and the visible columns in their order, to `POST /api/export/xlsx`. The server runs the list query again with the user's session and reads the whole filtered list, not just the loaded page. Above `maxRows` it answers 413 and the button shows a hint instead of a file. The sheet drops encrypted, sensitive, write-only and unreadable fields and virtual columns, so it never holds more than the list query would show this user. Reference columns show the label of the target instead of its id, joined with commas for multiple references. Timestamps use the time zone of the browser, falling back to the profile zone and then UTC. Text cells are always plain strings, never formulas. A `projectionList` query must honor `offset` or return `nextCursor`, otherwise the export stops after the first page. Personal access tokens are rejected on this route.

**Server groups.** With `grouping` the groups are the unit that loads. One `aggregate` query with `groupBy` returns every group with its count and the `totals` measures; the header shows these server numbers, never a count or sum over loaded rows. Each open group whose header is near the viewport loads its rows with the list query plus `<field> eq <key>`, in pages of the list's page size, and "Load more" at the end of the group fetches the next page. At most four groups load at once, a collapsed group sends no query, and the global pager and infinite scroll give way to the per-group paging in both pagination modes. `userChoice` stores the chosen field like the other view choices; "None" turns grouping off. A `relatedList` section groups the same way. An `expandableRow` takes `grouping` with a fixed `field` and no `userChoice` or `fields`; every other `table` option belongs on the entityList itself. The query behind the list must accept `aggregate` (`entityListSchema` does); a hand-written query answers it with `answerListAggregate`, otherwise the boot validator rejects the screen.

**Totals row.** `totals` sends one `aggregate` query without `groupBy` over the same filters and search, kept live like the list. Money measures come back per currency and show one amount per currency. When the server caps groups or search hits, the toolbar shows a hint (`truncated`, `searchTruncated`).

**Number range facet.** `facets: { amount: { display: "range" } }` on a `number`, `decimal`, `money` or `bigInt` field that is `filterable` shows from/to inputs. They land in the URL as `<screenId>.f.<field>.min` and `.max` and reach the query as `gte`/`lte` filters. Money is typed in major units and sent in minor units, scaled by 10^decimals of the field's currency: its literal `currency` code, the tenant currency for `currency: { kind: "tenant" }` (no bound is sent until it has loaded), otherwise the entity's `defaultCurrency` (EUR without one). Groups, totals and rows all follow the range.

**Session storage.** Choices live in `sessionStorage` under `kumiko.list.<tenantId>.<userId>.<storeKey>`, so they last for the tab only. The marker `kumiko.list.identity` records who wrote them. They are removed when the user or tenant changes, when the identity disappears, and on logout. An app without a current user keeps them in memory only and writes nothing to `sessionStorage`.

## `listDefaults`: one `table` block for every list

`listDefaults` sets one `table` block for every list screen of the app, the bundled features (users, tenants, jobs, sessions, audit and the others) included, so an app does not repeat its table standard on every screen.

```ts illustration
export default defineAppConfig({
  features: [...APP_FEATURES],
  listDefaults: {
    table: {
      rememberState: true,
      columnPicker: true,
      density: { userChoice: true },
      pinning: true,
      resizing: true,
      export: { xlsx: true },
    },
    pinFirstColumn: true,
  },
  client: { entries: ["src/client.tsx"] },
  ports: { dev: 4173, e2e: 4174 },
});
```

- The block reaches every `entityList`, `projectionList` and `relatedList` section of every composed feature: app features, feature packages such as Enterprise and the bundled features.
- A `table` block on the screen itself wins per key, so a single list sets `pinning: false` or `resizing: false` there; `export: undefined` drops the shared export for that list. `export` is left out on `relatedList` sections, where it is not allowed.
- `grouping` and `totals` are rejected in `listDefaults.table`, because they depend on the fields of one list. Set them on the screen's own `table` block.
- `pinFirstColumn: true` pins the first column left on every list where no column is pinned yet. It needs `table.pinning: true`.
- `composeFeatures` validates the block before it mixes it in. The mixed screens then pass the boot validator like any app screen, and `/api/schema` delivers them with the block, so the renderer needs no change.
- The option lives in `kumiko.config.ts` (`listDefaults`), where the managed `kumiko/schema.ts` reads it, and in the run options of `runProdApp`, `runDevApp` and `runWorkerApp` (`listDefaults`), which the app's bin files pass on like `validateBootOptions`. Both must carry the same value, so `kumiko check` and the running app see the same screens. An app whose `kumiko.config.ts` already calls `composeFeatures` can pass the option there as well; a second pass over already mixed screens changes nothing.

## List `bulkActions`

An `entityList`, `projectionList` or `relatedList` section takes `bulkActions`. Each entry names a writeHandler entry of the same screen's `rowActions`, which supplies handler, payload, label, icon, style and `visible`. The boot validator rejects an unknown id, a duplicate id and a row action of kind `clientAction`, `navigate` or `drawer`.

```ts illustration
rowActions: [
  { kind: "writeHandler", id: "delete", label: "Delete", handler: "task-board:write:task:delete", style: "danger" },
],
bulkActions: [{ id: "delete", rowAction: "delete" }],
```

**Form action.** An entry `{ id, label, icon, screen, idsField, visible }` opens the actionForm `screen` once for the whole selection instead of writing per row. The ids arrive as a `string[]` in `idsField`, a `multiSelect` with `display: "count"` that shows "n selected", so the form's handler runs once. The boot validator rejects an unknown screen, a screen that is no actionForm, and an `idsField` that is missing, not a count list, sensitive or left out of the layout. No `/api/write` runs per row and no confirm dialog appears; the form is the confirmation. An optional `visible` (a field condition like the one on a row action) limits the action to the rows it matches in the client only: the form receives only the matching selected rows, and the button is hidden while none of the selected rows matches. The boot validator rejects a `visible` that is no condition and, on an entityList, a field the entity does not have.

```ts illustration
bulkActions: [{ id: "swap-company", label: "props.swap-company", icon: "edit", screen: "swap-company", idsField: "propertyIds" }],
// target form: fields: { propertyIds: { type: "multiSelect", options: [], display: "count" } }
```

**Security.** A form action runs one write for all rows, so access and audit no longer run per row, and the client limit of 100 rows is no protection. The form's write handler must bound the list itself with `z.array(...).max(MAX_BULK_SELECTION)` (from `ui-types`) and check every id with a tenant-scoped read, answering `failNotFound` for an unknown or foreign id before it writes anything. The form action's `visible` only controls display and preselection in the client; a caller can post any ids of its own tenant to `/api/write`, so the handler must check the same condition (for example `archived` is not true) for every id and answer `failNotFound` or a validation error for a non-matching row before it writes.

With at least one bulk action the table gets a checkbox column on the left, a header checkbox for the loaded rows and a checkbox on every card in the card layout. A bar above the table shows "n selected", one button per action and "Clear selection". The bar shows an action only when it applies to at least one selected row (a row action's `visible`, or the form action's `visible`). When no action applies, it shows "No action applies to the selected rows." next to the count instead of the buttons. A list without `bulkActions` renders without the column.

![Task board with two selected rows, the bar shows 2 selected, Delete and Clear selection](/screenshots/tables/bulk-actions.png)

**Run.** A bulk action sends one `/api/write` per row, at most 4 at a time, so every row goes through the same access checks, hooks and audit event as a single click. There is no batch endpoint. Rows the row action's `visible` hides are skipped and counted. The bar shows the progress as a counter; "Cancel" stops new writes, running writes finish. Afterwards a banner shows succeeded, failed, skipped and not run, plus the first error. Failed and not-run rows stay selected for a retry, the others are deselected, and the list reloads.

**Confirm.** The dialog appears once for the whole selection and names the count. It appears when the bulk entry sets `confirm` (an i18n key with `{count}` and `{action}`) or the row action has `confirm` or `style: "danger"`.

**Limits.** The selection covers the loaded rows of the current page and at most 100 rows. There is no "select all matches across pages". Space toggles the focused row.

## actionForm `preview`

An `actionForm` takes `preview` to show what the submit will do before the user sends it, for example which row of a bulk action gets which new value. The panel sits above the submit button and runs a query over the form values.

```ts illustration
preview: {
  query: "task-board:query:task:set-status-preview",
  fields: ["taskIds", "status"],
  title: "Preview",
  facts: [{ field: "count", label: "Tasks that change" }],
  list: { field: "tasks", columns: [{ field: "title", label: "Task" }, { field: "after", label: "New" }] },
},
```

- The query payload is the current value of `fields` (all form fields when unset). It runs 300 ms after the last change of a sent field and not while a required field among them is empty.
- `facts` read numbers, strings or arrays from the result like the success box. `list.field` names an array of objects in the result; each `columns` entry shows one field of every object.
- A fact or column takes `type` (`text` default, `number`, `money`, `date`, `timestamp`) and formats like a list cell. A fact also takes `file`: a stored file id or an array of them, shown with name, download link and PDF preview. A `money` value is an object `{ amount, currency }` with `amount` in minor units (1250 is 12.50 EUR); `date` and `timestamp` values are ISO strings. The same `type` on a success fact formats the success box.
- On a phone the list turns into cards and every value carries its column label. A list column also takes `emphasize` (phone card: bold with a rule above, like a total; the table is unchanged) and `hideZeroOnCard` (phone card leaves out a zero amount or number; the table keeps it) and `multiline: true` (free text wraps and `\n` starts a new line, table and card). Signs in the labels ("− Paid", "= Open") make a card read as a calculation.
- `section` names a layout section id (fields section): the panel then renders at the end of that section instead of above the submit button. Boot rejects an id no fields section has. Without `title` the panel has no title row.
- After a successful submit that leaves the form open (no `redirect`, no `resetOnSuccess`, not in a drawer) the preview reloads once and keeps the submit locked until the new answer arrives. With `resetOnSuccess` the form remount asks again anyway.
- A failing query shows a warning in the panel and never blocks the submit. The panel shows a loading banner until the first result.
- Let the query and the write handler call one pure function, so the preview shows what the handler will do. The boot validator rejects an unknown query, a `fields` entry that is no form field, a fact or column without a label and a preview without facts and list.

## `DataTable`: `resetAll` and `onFilterReset`

The toolbar's reset button comes from `resetAll` (`active`, `onReset`). `onFilterReset` serves the phone filter sheet and the empty list; the web toolbar draws no button for it.

## File renderer: `previewOpenByDefault`

A field rendered with `{ format: "file" }` lists its files with a preview toggle. `previewOpenByDefault: true` opens the inline preview of the newest file (the last in the list) when the page loads, which suits a detail page whose main content is a contract or an invoice PDF:

```ts illustration
fields: [
  { field: "contractPdf", renderer: { format: "file", previewOpenByDefault: true } },
],
```

The preview mounts only for PDFs; other file types keep the closed toggle. Without the option the toggle starts closed, as before.

## File renderer: `viewInDrawer`

In a list column, `{ format: "file", viewInDrawer: true }` adds a View action next to the file name for PDFs. It opens the PDF viewer in a drawer; other file types keep only the link. The MIME type comes from `useFileMeta`, so all rows of a page share one `GET /api/files/meta` request. The documents list and the documents tab of record screens use it. `FileViewAction` is the same cell for custom columns:

```ts illustration
columns: [
  { field: "file", renderer: { format: "file", viewInDrawer: true } },
],
```
