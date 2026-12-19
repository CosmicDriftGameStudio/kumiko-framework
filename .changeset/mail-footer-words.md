---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Mails say "unsubscribe from these emails" instead of a word that sounds like signing out, the unsubscribe page promises only the ways a category really has, and a person in several administrations is told which one a mail comes from.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Clearer unsubscribe link, honest unsubscribe page, administration named in the mail footer
detail: The footer link reads "Diese E-Mails abbestellen" (English "Unsubscribe from these emails") and the unsubscribe page "Abbestellen" / "Abbestellt" in German. The page says "in the app" and "on your phone" everything stays as before only for the channels the category has; with neither it says only that the emails stop. `UnsubscribePlan` carries `hasInAppChannel` and `hasPushChannel`. The footer reason of a catalog mail, also the one to a substitute, adds "This email comes from {workspace}." when the person belongs to more than one administration; not for security mails or the combined mail. New keys `mail.footerNote.workspace`, `mail.unsubscribe.scopeRestAppPhone`, `scopeRestApp`, `scopeRestPhone`; `scopeWorks*` no longer mention the app.
migration: None. Apps that override the changed `mail.*` texts or build an `UnsubscribePlan` themselves add the two new flags.
-->
