---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-server-runtime": patch
---

A page head resolver's robots value reaches the HTML and the X-Robots-Tag response header.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Page head resolvers can set robots, sent as meta tag and X-Robots-Tag
detail: PageHeadMeta takes robots (for example noindex, nofollow). The index HTML gets the robots meta tag and the production static server also sends an X-Robots-Tag header, so crawlers that skip the HTML obey it.
-->
