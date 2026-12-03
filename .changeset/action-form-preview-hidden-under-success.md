---
"@cosmicdrift/kumiko-renderer": patch
---

An action form hides its preview while the success box shows. The preview still reloads after the submit and keeps the submit locked when its answer says so, but its new facts and banner (for example "2 skipped" right after both rows were handled) no longer sit under the success message. The next edit clears the success box and shows the preview again.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Action-form preview hidden under the success box
detail: ActionFormPreviewPanel takes a concealed flag that renders nothing but keeps querying and reporting the submit gate; the action form sets it while its success box shows.
-->
