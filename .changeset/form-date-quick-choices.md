---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Date quick choices and text chips on form fields, a status edit in the detail header, and `prefill` on actionForm fields.

<!-- kumiko-changes
feature: framework
type: improvement
title: Date quick choices, text chips and a status edit at the header badge
detail: New form field options `quickChoices` (date) and `textChips` (multiline text), `addDays` on `prefill: { kind: "today" }`, and `header.statusEdit` on projectionDetail. `prefill` declared on an actionForm field was ignored before; it now fills the field and is checked at boot.
-->

<!-- kumiko-changes
feature: auth-email-password
type: improvement
title: issue-login-link can sign in on opening, without a click
detail: `redeemOnOpen: true` is for a server that redirects the person's browser to the link itself. The login-link page then redeems it while loading, unless the browser is signed in as someone else (then the click stays); such a link lives 60 seconds at most and replaces only an earlier redeem-on-open link, never one already handed out or mailed. Never send it by mail. Links requested by mail keep the click.
-->

Existing options: `quickChoices` and `textChips` depend on the field's content (`prefill` sets one value and offers no choice, `footerActions.patch` submits, `aiAssist.chips` steer a query); `addDays` moves the date of the existing today prefill, which could not be shifted; `statusEdit` edits at the header badge what a column edit only offers in lists, without one action button per status value.
