---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
---

An app with the open invite link passes `kumiko check` and schema generation without mail settings; a missing `invite` option now stops the server start instead.

<!-- kumiko-changes
feature: auth-join-link
type: fix
title: The invite option is checked when the server starts
detail: `createAuthJoinLinkFeature` needs the `invite` option of auth-email-password, which usually depends on the mail settings of the server. The check ran in `validateBoot` and so failed in schema generation and CI. It is a start check now. `r.startCheck` hands its function the mounted features, as `r.bootCheck` does.
-->
