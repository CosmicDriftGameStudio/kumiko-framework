---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The notification settings page promises only what the app has, says what the team has set when you chose differently, and names the one or two people who changed a team default at once.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Notification settings name only what exists, show the team value, name few deviating people
detail: The page "Notifications" mentions the notifications list and the phone only when the app has them (`delivery:query:notification-settings` returns `appHasInbox`; `channels` lists only channels the app has mounted, so no row or switch stands for another). An app without the in-app list neither offers nor accepts "Only if unread" (set-preference and set-policy answer `when_unread_not_possible`), because nothing could be read there; a choice or team default of that kind stored earlier sends at once and is shown as "Immediately"; `neverMailHintKey` in kumiko-types takes the category and the push state, and the hint under "Never" no longer sends people to an app list that does not exist. Under a switch or choice that you set differently from the team default stands "In the team: {value}" (not under a fixed default). The heading "Regularly by email" is now "Email only", "Setting for {name}" is now "Your settings at {name}". On "Team notifications" up to two people who changed a topic are named without opening a list.
migration: None. Apps that translate these keys themselves get the new keys `delivery.settings.introAfterNoPhone`, `introNoInbox`, `introMailOnly`, `modeHint.neverPushOffNoInbox`, `modeHint.neverNowhere`, `teamHolds` and `delivery.team.deviatingInline`.
-->
