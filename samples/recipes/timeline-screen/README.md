# Timeline screen

A broadcast schedule as a `timeline` screen: lanes (seasons, events, occasions) on
a time axis, each lane backed by its own query. This recipe ships one feature with
three lane queries and the `schedule` screen. The queries read a static list that
stands in for a projection.

## What it shows

- **One query per lane**: a lane names `id`, a translation key as `label`, the qualified
  `query` and an optional default `tone`. Boot rejects an empty lane list, a duplicate
  lane id and a query that is not registered.
- **The lane query contract**: the screen sends `{ from, to }` (ISO dates, `to` is the last day
  of the visible window) plus the filter value under `filter.payloadKey` once one is picked.
  The query answers `{ rows }`; each row has `id`, `start`, optional `end`, `title`, optional
  `subtitle`, `kind` (`bar`, `gap`, `flag`), optional `tone` and optional `screen`.
- **Kinds**: a `bar` runs from `start` to `end`; a `gap` is drawn dashed and marks a hole in the plan;
  a row without `end` is a flag, a point in time. A date-only `end` counts through the end of that day.
- **Overlap stacks**: entries of one lane that run at the same time get an extra row, so nothing
  is hidden behind another entry.
- **Views**: Month, Quarter (default) and Year, with Back, Today and Next. The year view lays
  the twelve months out in percent of the page width, so it never scrolls sideways.
- **Lane chips and filter**: a chip per lane switches the lane on and off; the optional `filter`
  is a select whose value joins every lane query.
- **Click-through**: a row with `screen` opens that screen with the row `id` as the record id,
  like a list row click.
- **Answers are checked once**: the renderer validates every lane answer at the boundary and
  shows an error for a lane that breaks the contract instead of guessing.
- **Not included**: dragging or resizing entries.
