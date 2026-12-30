# Admin dashboard stats example

Key figures on a dashboard. This recipe ships a `ticket` entity, one query
handler that returns the figures as a flat object, and a `dashboard` screen
with a stat group (open, closed) and a single stat (total).

The point is to show how the three pieces connect: the screen only names a
query and the fields to read, the query does the counting.

## What it shows

- **Panels reference a query by qualified name**: each `stat` carries
  `query: "tickets:query:ticket:stats"`. The dashboard calls that handler and
  renders the result.
- **`valueField` picks a field from a flat result**: the handler returns
  `{ open, closed, total }`, and each stat names one of those keys.
- **`stat-group` and `stat`**: a group shows several stats side by side under
  one title, a top-level `stat` stands alone.
- **Counting happens in the database**: the handler calls the executor's
  `list` with `filter`, `limit: 1` and `totalCount: true`. The total is counted
  over the whole WHERE clause, so no rows are loaded just to be counted.
- **Labels are translation keys**: declared with `r.translations`.
- **`progress-list` head from the answer**: `labelParams` fills the `{month}` of the
  label from the query answer and `subtitleField` shows the period muted at the head's right.
- **`list` title from the answer**: the same `labelParams` on a `list` panel fills the title
  ("Recent tickets ({total} in all)") from a top-level field of the list's answer.
- **List footer without a link**: `footerLink` with only `moreText` (no `label`)
  shows the muted "k more" count under the list.
- **Record-bound dashboard**: `ticket-record-dashboard` binds to a record with `record`
  and embeds the `ticket-card` projectionDetail as a screen panel; the record id
  becomes its entityId.
- **Gated toolbar button**: `visibleWhen` on a toolbar action asks a flat
  capability query; the button is hidden while it loads or fails.
- **Fallback by reason**: `fallback: { forbidden, notFound }` renders a screen on
  403/404 of the gate query; other reasons get the default notice or an error
  banner with retry.
- **Named filter shared by tile and list**: the entity declares `namedFilters`,
  the `ticket-queue` entityList lists the id in `namedFilters`, and the
  `open-work` stat counts through the list's own query with `params.namedFilter`
  and `navigate`. A click opens the queue filtered by the same rule, so tile and
  list cannot drift.
- **`resultField` shares one query across panels**: `ticket-overview` answers
  `{ stats, recent }` from one query, and each panel reads its part with
  `resultField`. Panels with the same query and params load with one request;
  boot validation checks `valueField` and `columns` against the schema of that field.

- **Work list (`ticket-today`)**: `rowActions` puts a button on every row (here a drawer with the
  record), `showHeader: false` leaves the column names to screen readers and aligns the panels, `collapsedByDefault` starts a panel
  closed with its count, and `emptyStart` replaces the screen while its query has no rows.
- **Design options (`ticket-design`)**: `showTitle` draws the screen title as page heading with the
  `headerSubtitle` query text below it; `layout: "main-side"` with `sideWidth: "wide"` gives the side
  column two fifths. A `stat-group` with `framed: false` shows separate cards, and `subToneField`
  colors each sub line from the answer. `stacked-bars` takes `barValueLabels`, `highlightLast`,
  `hideYAxis`, `hideLegend`, `labelEveryBucket` and `lastBucketLabel: "date"`; `segment-bars` takes
  `layout: "rows"`, `hideLegend` and `singleTone`. A `timeseries` chart takes `plotHeight` for a
  taller main line, and `timeRange.placement: "header"` puts the range switch into the page header
  (below `sm` it stays above the panels).
- **Header toolbar actions (`ticket-list`)**: an explicit `toolbarActionsPlacement: "header"` puts
  every toolbar action without confirm into the page header, not only primary ones.

## When to reach for it

You want a landing screen with a few numbers: open items, overdue invoices,
this month's revenue. Write one query per screen that returns every figure,
and let the stats pick their field.

## Source

The whole feature lives in `src/feature.ts` (~100 lines). The integration test
checks that every stat reads a field the query returns, and that the query
counts open and closed tickets correctly.

```bash
bun kumiko test integration samples/dashboard-stats
```
