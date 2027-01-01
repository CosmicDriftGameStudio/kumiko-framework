---
"@cosmicdrift/kumiko-bundled-features": patch
---

Table PDF footers can have up to three lines.

<!-- kumiko-changes
feature: renderer-pdf
type: fix
title: Long PDF footers wrap instead of being cut off
detail: Line breaks in `footerText` are kept, long lines wrap, and the table area shrinks by the extra lines. Anything beyond three lines is cut with an ellipsis.
-->
