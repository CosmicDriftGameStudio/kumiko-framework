---
"@cosmicdrift/kumiko-renderer": patch
---

An action form that redirects after the submit shows its successMessage as a toast. Before, the redirect left the form without any feedback, so users submitted again to be sure. Without a redirect the success box stays as before. On wide screens the toast viewport now sits above the sticky footer, so a toast no longer covers the submit button of the next form or the list pagination.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Action form toasts its success message on redirect
detail: A redirecting form with a successMessage sends it as a success notice to the ActionNotifier, which the web shell shows as a toast. The desktop toast viewport sits above the sticky footer (sm:bottom-16 instead of sm:bottom-0); phones keep the top position.
-->
