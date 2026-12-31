---
"@cosmicdrift/kumiko-bundled-features": patch
---

Importing `template-resolver/web` no longer loads the document editor libraries at app start.

<!-- kumiko-changes
feature: template-resolver
type: improvement
title: The document editor is no longer part of your app's start bundle
detail: Importing template-resolver/web pulled tiptap and prosemirror into the first download, although the editor itself loads on demand. They now arrive only when an editor is opened. You do not need to change anything.
-->
