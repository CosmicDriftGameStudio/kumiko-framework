---
"@cosmicdrift/kumiko-testing": patch
"@cosmicdrift/kumiko-framework": patch
---

New test helper `freeLoopbackPort` finds a port for a server a test reaches through 127.0.0.1.

<!-- kumiko-changes
feature: framework
type: improvement
title: Test helper for a port no other program answers on
detail: With port 0, macOS can hand a test server on all addresses a port that another program already holds on 127.0.0.1; that program then answers the test. `freeLoopbackPort` from kumiko-testing/helpers returns a port that is free on both, and throws any bind error other than an occupied port.
-->
