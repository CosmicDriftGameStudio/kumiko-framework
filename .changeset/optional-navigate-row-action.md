---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

A navigate row action takes `optional: true`: when the target `screen` belongs to a feature that is not mounted, boot accepts it and the action is not in the schema the client gets. The token list and the token log link to each other this way, so personal-access-tokens boots without audit and the other way round, with no option on either feature.

<!-- kumiko-changes
feature: framework
type: improvement
title: A navigate row action can point at an optional feature
detail: `optional: true` on a navigate row action lets boot accept a target screen of a feature that is not mounted; the action is then left out of the client schema.
migration: None.
-->
