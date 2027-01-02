---
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

New apps start on Bun 1.5.0. The framework and its tests run on Bun 1.5.0, and its libraries are on their newest minor versions. An inbound mail whose HTML is nested deeper than 999 levels is stored without `bodyHtml`, text and original stay; the limit was 1000, where sanitize-html 2.19 now cuts a mail off without a report.

<!-- kumiko-changes
feature: framework
type: improvement
title: Scaffolded apps pin Bun 1.5.0
detail: The framework builds and tests on Bun 1.5.0. Bun 1.4.5 stays the minimum for existing apps.
migration: Optional. Raise BUN_VERSION in an existing deploy Dockerfile to 1.5.0 and bun-types to ^1.5.0 by hand. On Bun 1.5.0 a module mock ends with the test file that made it, and mocking a module again drops importers that are already loaded; move mocks shared by several test files into a preload.
-->

<!-- kumiko-changes
feature: dev-server
type: improvement
title: Managed workflows pin the infra reusables 3.8.0
detail: The reusable workflows install and build with Bun 1.5.0.
migration: After the bump run `kumiko sync-managed --write` and commit the result. Raise BUN_VERSION in the deploy Dockerfile and `bun-types` with it, so CI and image run the same Bun.
-->
