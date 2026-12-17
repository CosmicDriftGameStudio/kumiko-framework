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
feature: renderer
type: improvement
title: An open form shows what someone else saved
detail: When another user saves the record being edited, the form shows "Changed meanwhile" with the fields, takes over the values the user has not touched and keeps the rest. A field both changed shows the other value below the input and has to be decided before saving. A waiting row that leaves the list says "gone" beside its title (`rowNote` on `DataTable`) and on the web carries grey diagonal stripes. A save refused because the record moved on (`version_conflict`) no longer offers "Reload": the form merges the newer record and saves once more by itself unless a field needs a decision, so `render-edit-form-error-reload` is gone from entityEdit forms that edit a stored record. An own `Form` primitive renders the notice from the new `liveNotice` slot.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Searched, grouped and restricted lists stay calm too
detail: Lists with a search term, server groups, projections or restricted row access no longer reload under the reader. They swap changed rows in place and keep new or dropped entries behind the "n new, n gone" button. Closed groups show new counts at once, open ones together with their rows. A failed refresh shows the error banner above the rows.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Tags, notes, folders, timelines, sub-lists and linked names are live
detail: The sections of a detail page refetch in one batch with the rest of the page when their data changes, and a half-typed note stays. A renamed customer, property or other linked record shows its new name in lists and reference fields without a reload. The list of open field approvals and a record's letter drafts are live as well.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Detail pages are live by default
detail: A projectionDetail screen refetches its record, tab counters and related lists when an entity named by its query changes. It used to need `live: true` on the screen; `live: false` now switches it off.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: What you save yourself is in the list at once
detail: A list that stays open under a form (native app, drawer) showed your own new entry only behind "Show 1 new entry". Entries this session wrote in the last ten seconds now appear, change or leave without a click; the button stays for changes by others.
-->

<!-- kumiko-changes
feature: sessions
type: improvement
title: Member list, sessions, tokens, delivery log and template overview refresh by themselves
detail: A team admin with the member list, the session list, the API token list, the delivery log or the template overview open sees someone else's change within about a second, without a reload. Revoking a session or token and every delivery attempt announce themselves to the tenant. These signals reach every open client of the tenant and carry neither a person nor a token or session, only that one was created or revoked. The "my sessions" and "my tokens" lists stay without live updates: signing in announces nothing.
-->
