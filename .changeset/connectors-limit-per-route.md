---
"@cosmicdrift/kumiko-bundled-features": patch
---

Each connector route counts its own calls per address.

<!-- kumiko-changes
feature: connectors
type: fix
title: A connector heartbeat no longer lowers the upload limit of its address
detail: The pairing, token, upload and heartbeat routes shared one counter per client address, and every call capped it at the limit of its own route. After a heartbeat (60 per minute) at most 60 of the 600 uploads per minute were left. Each route now has its own counter, so several connectors behind one address no longer slow each other down through heartbeats.
-->
