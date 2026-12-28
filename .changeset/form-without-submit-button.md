---
"@cosmicdrift/kumiko-framework": minor
---

A form that would have no submit button now fails at boot with the reason and the fix.

<!-- kumiko-changes
feature: framework
type: breaking
title: A form whose every field is locked or hidden fails at boot without submitPrefilled
detail: An actionForm or secretMint with only `readOnly: true` or `visible: false` fields showed no submit button. Boot now stops with `screen/form-without-submit-button`. Hidden-only forms asked as a confirm dialog (row action with redirect or drawer) and forms with conditions, wizard steps, uploads, lists, extension sections or section actions are exempt.
affects: all
migration: Set `submitPrefilled: true` on the screen, or make a field editable. A form that only custom code reaches through `useNavigateWithInitialValues` with `submitThrough` needs `submitPrefilled: true` too.
-->
