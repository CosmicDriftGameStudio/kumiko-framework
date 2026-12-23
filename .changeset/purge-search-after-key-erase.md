---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Erased personal data no longer stays findable when the search index was being written during the erase.

<!-- kumiko-changes
feature: framework
type: fix
title: No plaintext of an erased person is left in the search index
detail: The search consumer decrypts first and writes later. When a person's key was erased in between, the purge ran before that write and the plaintext stayed searchable. After the key erase the purge now waits for a running turn of the search consumer (`purgeSearchDocumentsAfterKeyErase`). The cleanup of user-data-rights purged only before the erase; it now purges after it as well.
migration: None. An index that may hold such a document is cleaned by a reindex, which skips fields whose key is erased.
-->
