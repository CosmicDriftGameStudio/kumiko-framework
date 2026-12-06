---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

The timeline screen follows the schedule design: one header row, a rolling quarter, chips, labels beside thin bars and lane icons.

<!-- kumiko-changes
feature: renderer
type: improvement
title: timeline screen: header row, rolling quarter, chips, pin labels, lane icons
detail: Arrows, "Today", window label, view switch and `actions` sit in the shell page header. The quarter is a rolling window of 17 weeks starting on the Monday before this week, paged by 13 weeks, with a week axis ("dd.mm."); the year view labels its arrows with the neighbouring years. Lane chips start with "All lanes", the filter is a chip row. A bar narrower than 7 % of the track puts title and subtitle beside it (pin style), a flag shows title and subtitle or date. `TimelineLane.icon` shows a nav icon before the lane name, `panels` render as cards below the lanes. New i18n keys kumiko.timeline.allLanes and kumiko.timeline.axis.week; kumiko.timeline.quarter-label is gone. Label widths are measured (track via ResizeObserver, text via canvas) instead of a fixed 10 % share, so weekly pins sit side by side and a bar carries its title only when it fits; without layout the old share applies. `TimelineLane.views` limits a lane and its chip to some views, `TimelineFilter.allLabel` renames the clearing chip, header actions keep their icon (`HeaderActionsBar` gets `hideIcon`), and a view switch from a quarter reaching into next year now lands on next year. A lane row can set `entityId` (target id of `screen`, default `id`, so a composite row id no longer reaches the detail page), `params` (search parameters of the target, e.g. `{ tab: "episodes" }`) and `clientAction: { action, payload? }` (runs the registered client action without a success toast; wins over `screen`). Every entry kind with a `screen` or `clientAction` is a labelled button with hover and focus ring. A tabs detail screen opens on the tab named by the `tab` search parameter (an unknown id opens the first tab).
-->
