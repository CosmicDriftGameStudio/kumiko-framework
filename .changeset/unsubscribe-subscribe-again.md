---
"@cosmicdrift/kumiko-bundled-features": patch
---

"Subscribe again" after unsubscribing lifts the block, so mails arrive again.

<!-- kumiko-changes
feature: delivery
type: fix
title: Subscribing again after unsubscribing brings the mails back
detail: With unsubscribePage.resubscribePath set, the result page only linked to the app's subscribe page and the address stayed blocked. It now shows a "Subscribe again" button that lifts the block and then forwards to that path.
-->
