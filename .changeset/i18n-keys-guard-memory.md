---
"@cosmicdrift/kumiko-guards": patch
---

The i18n keys guard no longer loads the installed `@cosmicdrift` packages as one TypeScript program, so it needs a fraction of the memory and time, and it now also finds keys that compiled packages import from a sibling file.
