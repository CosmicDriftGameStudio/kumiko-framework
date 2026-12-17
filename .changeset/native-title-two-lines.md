---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

In a native list, a title column with `multiline` takes up to two lines instead of being cut off after one. The email on top of the native account page is centred and keeps the page margin.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native rows can show a title on two lines
detail: A native list row always cut its title after one line, so the part that tells two rows apart (an amount, a street number) was lost. A title column declared with `multiline: true` now wraps to a second line. On the account page a long email started at the screen edge; it is now centred inside the page margin.
migration: None.
-->
