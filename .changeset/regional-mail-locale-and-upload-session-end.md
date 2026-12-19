---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
---

A person whose account stores a regional locale such as `en-US` gets mails and documents in that language again. The stored template was looked up under the exact tag and then under the fallback `de`, so an English account got the German mail. The language without its region is now tried in between. An upload after the session ended shows the sign-in page again instead of only "failed": the client now also reads the nested error the auth layer answers with.

<!-- kumiko-changes
feature: template-resolver
type: fix
title: Stored templates resolve a regional locale to its language
detail: resolveTemplate, resolveLayout and the variant lookups try the requested locale, its language without the region, then FALLBACK_LOCALE. Before, "en-US" skipped a stored "en" template.
migration: None.
-->
