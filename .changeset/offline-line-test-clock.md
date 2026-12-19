---
"@cosmicdrift/kumiko-renderer": patch
---

The test for the offline line of the iPhone system look pins its clock. It expected the time without a date, which is only correct on 2026-12-18, so it failed on every later day.

<!-- kumiko-changes
feature: renderer
type: fix
title: Offline line test pins its clock
detail: The test compared a fixed answer time of 2026-12-18 with the real clock and failed from 2026-12-19 on. It now runs at a fixed time. The published code is unchanged.
migration: None.
-->
