---
"@cosmicdrift/kumiko-framework": patch
---

A list looks up each subject key once per page instead of once per row. Rows that share a subject, for example all rows under the tenant key, cost one lookup. Keys are never kept between reads, so an erased key is gone with the next list.

<!-- kumiko-changes
feature: framework
type: improvement
title: One key lookup per subject and list page
detail: Lists and eager-loaded references decrypted every row with its own key lookup, so a page of 200 rows under one subject asked the key store 200 times. The rows of one read now share the lookup. Nothing is cached between reads, an erased key takes effect with the next one.
migration: None.
-->
