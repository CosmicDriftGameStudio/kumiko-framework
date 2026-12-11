---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Push delivery logs a failed device send (without the token) and serializes concurrent registrations of the same device token. The helpdesk "my requests" list pages with a cursor instead of cutting off, and the admin-report label reads the same in every locale. page-render exports `createSafeMarkdownRenderer` to build the markdown renderer once per page kind. The handbook re-scrolls when the same anchor is clicked twice.

<!-- kumiko-changes
feature: helpdesk
type: fix
title: Helpdesk request list pages with a cursor and push logs failed sends
detail: The helpdesk "my requests" list pages with a cursor instead of cutting off, and the admin-report label reads the same in every locale. Push delivery logs a failed device send (without the token) and serializes concurrent registrations of the same device token. page-render exports createSafeMarkdownRenderer to build the markdown renderer once per page kind. The handbook re-scrolls when the same anchor is clicked twice.
-->
