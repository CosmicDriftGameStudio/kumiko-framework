---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-ai-agent": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A reported stream error no longer shows the app as offline, a form with a preview in its sidebar stays a page, a dialog with a table is wide enough to read it, the assistant's card writes amounts as money, and the invite link button keeps its own width.

<!-- kumiko-changes
feature: renderer
type: fix
title: An error inside a running answer no longer shows "No connection to the server"
detail: When the server reported an error in the middle of a stream, for example an overloaded AI provider, the client counted it as a network failure and showed the offline banner over the whole app. Only a connection that really drops does that now.
-->

<!-- kumiko-changes
feature: auth-email-password
type: fix
title: The "Create link" button on the team page keeps its own width
detail: The button of the open invite link card was stretched across the whole page.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: A dialog that holds a table is wider
detail: A form without any input is asked in a dialog. When it showed a preview table, the dialog cut off the right columns; it now grows to 56rem as soon as it holds a table.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: A form without inputs keeps its sidebar
detail: Since 0.431.0 an actionForm without any visible input is asked in a dialog, which dropped the components in its slots, such as the preview of a letter that is about to be approved. A form with slots stays a page.
-->

<!-- kumiko-changes
feature: ai-agent
type: fix
title: The assistant's card shows amounts as money
detail: A money field of a proposed step was listed as its raw parts, "amount: 1749000" and "currency: GBP". The card now writes "£17,490.00" in the format of the user's language.
-->
