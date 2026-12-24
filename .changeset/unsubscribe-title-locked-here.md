---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The unsubscribe page no longer says "Done" when the workspace of the mail keeps sending.

<!-- kumiko-changes
feature: delivery
type: fix
title: The title of the unsubscribe page matches its text
detail: When the workspace of the link keeps a mail switched on for everyone and only other workspaces stop it, the page said "Done. {topic} no longer comes by email." right above "From this workspace these emails keep coming." The title now says "Saved. {topic} keeps coming from this workspace."
migration: None. An app with its own language adds `mail.unsubscribe.topicDoneElsewhereTitle`; until then the English text is shown.
-->
