---
"@cosmicdrift/kumiko-renderer": patch
---

`createStubNav` in `@cosmicdrift/kumiko-renderer/testing` builds a navigation object for component tests. A test passes only the parts it looks at.

<!-- kumiko-changes
feature: renderer
type: improvement
title: createStubNav builds the navigation object of a component test
detail: `createStubNav({ route, navigate })` from `@cosmicdrift/kumiko-renderer/testing` returns a complete `NavApi` for `NavProvider`: no route, no search params, every call does nothing, `hrefFor` returns an empty string. Overrides replace single members. It sits next to `createMockDispatcher` and `createStubPrimitives`.
-->
