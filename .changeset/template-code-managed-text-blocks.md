---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

template-resolver: codeManagedTextBlocks option; the text-block editor turns writing off for code-managed system blocks.

<!-- kumiko-changes
feature: template-resolver
type: improvement
title: App-seeded text blocks can be locked against editing
detail: createTemplateResolverFeature({ codeManagedTextBlocks: [slug] }) makes every text-block write path on the system tenant refuse those slugs with text_block_code_managed, even for a SystemAdmin: set, collection-set, toggle-status (archive and publish) and discard-draft. A user-owned collection is not affected, its entries are the user's own. by-slug and the collection item query report codeManaged, and the text-block editor says that the text is maintained centrally and shows no save bar for such a block.
-->
