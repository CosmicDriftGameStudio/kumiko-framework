---
"@cosmicdrift/kumiko-ai-agent": patch
---

"Run without asking from now on" now shows only when a click really stops the asking: the assistant is in edit mode and no step sends something outside, is high-risk or has a consequence.

<!-- kumiko-changes
feature: ai-agent
type: fix
title: "Run without asking from now on" appears only where it works
detail: The link on a proposal card used to show in approve mode too, where the saved rule has no effect. The turn now carries `alwaysApprovable`, set only in edit mode and only when no step is high-risk, sends something outside or has a consequence. The web chat shows the link only then and only with the edit add-on mounted.
-->
