---
"@cosmicdrift/kumiko-guards": patch
---

check-security picks the latest-expiring active exception per advisory, and the bundled picomatch exception is renewed to 2026-12-29.

<!-- kumiko-changes
feature: guards
type: fix
title: Security check uses the latest-expiring exception
detail: When the bundled list and a repo list both carry an exception for the same advisory, `kumiko-guards security` now uses the active entry with the latest `expires`. A repo can renew an exception without waiting for a guards release, and an early bundled date no longer triggers the expiring-soon block. The bundled picomatch exception (GHSA-FC5Q-39XC-VJPF) runs until 2026-12-29.
-->
