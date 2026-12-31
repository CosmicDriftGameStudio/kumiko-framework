---
"@cosmicdrift/kumiko-dev-server": patch
---

`kumiko-dev` takes a server file as its first argument and refuses a flag there.

<!-- kumiko-changes
feature: dev-server
type: fix
title: kumiko-dev refuses a flag in place of the server file
detail: `kumiko-dev --eval=…` used to hand the flag to bun. It now prints the usage and exits with code 2. Flags for bun still go before the script (`bun --preload ./x.ts kumiko-dev src/server.ts`), flags for the server after the file.
-->
