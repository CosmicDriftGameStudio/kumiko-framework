---
"@cosmicdrift/kumiko-framework": patch
---

IP-keyed rate limits now count an IPv6 client by its /64 prefix, and an IPv4-mapped IPv6 address like the plain IPv4. The resolved client IP in requests, audit and handler deps stays the full address.

<!-- kumiko-changes
feature: framework
type: fix
title: IPv6 clients are counted per network, not per address
detail: A client holding a whole IPv6 /64 could no longer dodge IP-based limits by switching addresses; all addresses in one /64 now share a counter. Addresses written as IPv4 inside IPv6 (::ffff:1.2.3.4) count like the plain IPv4. The client IP stored in audit and passed to handlers is unchanged.
-->
