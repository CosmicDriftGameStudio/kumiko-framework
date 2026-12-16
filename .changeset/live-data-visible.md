---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Screens keep up with other people's changes without moving under the reader: an open form shows what someone else saved and keeps the input, every list swaps changed rows in place, and tags, notes, folders, timelines, sub-lists and the names of linked records refresh by themselves.

<!-- kumiko-changes
feature: live-updates
type: improvement
title: An open form shows what someone else saved
detail: When another user saves the record being edited, the form shows "Changed meanwhile" with the fields, takes over the values the user has not touched and keeps the rest. A field both changed shows the other value below the input and has to be decided before saving. An own `Form` primitive renders the notice from the new `liveNotice` slot.
-->

<!-- kumiko-changes
feature: live-updates
type: improvement
title: Searched, grouped and restricted lists stay calm too
detail: Lists with a search term, server groups, projections or restricted row access no longer reload under the reader. They swap changed rows in place and keep new or dropped entries behind the "n new, n gone" button. Closed groups show new counts at once, open ones together with their rows. A failed refresh shows the error banner above the rows.
-->

<!-- kumiko-changes
feature: live-updates
type: improvement
title: Tags, notes, folders, timelines, sub-lists and linked names are live
detail: The sections of a detail page refetch in one batch with the rest of the page when their data changes, and a half-typed note stays. A renamed customer, property or other linked record shows its new name in lists and reference fields without a reload. The list of open field approvals and a record's letter drafts are live as well.
-->
