---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
---

The helpdesk report form asks "What would you like?" for a wish and "What would you like to know?" for a question instead of "What happened?"; German has a formal variant.

<!-- kumiko-changes
feature: helpdesk
type: improvement
title: Report form message label follows the kind
detail: The required message field of the report form is labelled by the selected kind through a byField label ref; a wish gets helpdesk:report.field.message.wish, a question helpdesk:report.field.message.question, a bug keeps helpdesk:report.field.message. locale-de carries both keys in informal and formal address.
-->
