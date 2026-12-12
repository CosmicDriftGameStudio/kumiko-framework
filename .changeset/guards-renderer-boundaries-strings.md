---
"@cosmicdrift/kumiko-guards": patch
---

The renderer boundaries guard no longer reads tag-like placeholders inside double-quoted strings as JSX tags.

<!-- kumiko-changes
feature: guards
type: fix
title: Renderer boundaries guard skips placeholders in strings
detail: A string such as "Input <kind> onFilesPicked" in packages/renderer/src was reported as a forbidden <kind> JSX tag. The JSX check now ignores the contents of double-quoted strings; real JSX tags outside strings are still reported.
-->
