---
"@cosmicdrift/kumiko-testing": patch
---

The prod-boot e2e launcher runs migrations and the server as the non-bypass application role, so a production boot with row level security on starts locally instead of stopping at the superuser check.

<!-- kumiko-changes
feature: testing
type: fix
title: prod-boot e2e boots as the non-bypass application role
detail: defineProdBootE2eConfig created its database as the superuser from DATABASE_URL and booted with it, which the production RLS check refuses ("has SUPERUSER and BYPASSRLS"). The launcher now creates the database owned by kumiko_app (createEmptyDatabase takes applicationRole) and applies the schema and boots the server with that role, as setupTestStack does.
-->
