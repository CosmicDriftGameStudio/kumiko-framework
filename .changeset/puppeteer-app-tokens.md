---
"@cosmicdrift/kumiko-framework": patch
---

The puppeteer service accepts a token per customer app besides the shared one.

<!-- kumiko-changes
feature: framework
type: improvement
title: Per-app tokens for the puppeteer service
detail: With `PUPPETEER_APP_TOKEN_KEY` set (at least 32 chars), `/render` and `/rasterize` also accept `<appId>.<sig>` where sig is the unpadded base64url HMAC-SHA256 of the appId under that key. `PUPPETEER_BLOCKED_APP_IDS` (comma list) answers 401 for those apps. The shared `PUPPETEER_AUTH_TOKEN` keeps working.
-->
