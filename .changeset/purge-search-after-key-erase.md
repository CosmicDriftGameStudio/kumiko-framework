---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Erased personal data no longer stays findable when the search index was being written during the erase.

<!-- kumiko-changes
feature: framework
type: fix
title: No plaintext of an erased person is left in the search index
detail: The search consumer decrypts first and writes later. When a person's key was erased in between, the purge ran before that write and the plaintext stayed searchable. The purge next to the key erase now waits for a running turn of the search consumer (`purgeSearchDocumentsAfterConsumerTurn`). The cleanup of user-data-rights purges once more right before it erases the key, so a search outage at that point leaves the key and the next run repeats the whole cleanup. A running reindex waits for such an erasure before it checks what it wrote. A row with a field it cannot decrypt (key service down) leaves the index and is listed in `failures`, so the run asks for a repeat.
migration: None. An index that may hold such a document is cleaned by a reindex, which now removes the documents of rows whose key is erased.
-->
