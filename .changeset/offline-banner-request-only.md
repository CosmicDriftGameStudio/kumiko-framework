---
"@cosmicdrift/kumiko-renderer": patch
---

The offline hint only shows when a request to the server actually fails, no longer when the browser alone reports no network.

<!-- kumiko-changes
feature: renderer
type: fix
title: offline hint only on a failed request
detail: The banner "No connection to the server" followed `navigator.onLine` as well as the dispatcher status. Chrome on macOS reports offline behind VPNs and virtual network adapters while every request succeeds, so the banner stayed up on a working connection. It now follows the dispatcher status alone: a real outage shows the banner once the next request fails, so an idle screen no longer shows it right away.
-->
