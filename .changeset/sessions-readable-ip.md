---
"@cosmicdrift/kumiko-bundled-features": patch
---

The signed-in devices list shows an IPv4 address without its IPv6 mapping.

<!-- kumiko-changes
feature: sessions
type: bugfix
title: Device list shows plain IPv4 addresses
detail: An address a dual-stack socket reported as "::ffff:192.0.2.7" now reads "192.0.2.7" in the list of signed-in devices; real IPv6 addresses stay as they are.
-->
