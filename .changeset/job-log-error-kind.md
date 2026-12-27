---
"@cosmicdrift/kumiko-framework": patch
---

A warning or error line that a job handler logs and that ends in the kind of error (class and code, such as `Error (EENVELOPE)`, the shape `errorKindOf` returns) now carries that kind in the server log as `errorKind`. Before, everything after the first colon was dropped from the server log.

<!-- kumiko-changes
feature: framework
type: improvement
title: Job log lines name the kind of error in the server log
detail: A warn or error line logged by a job handler that ends in an error kind (class and code) now carries errorKind in the server log. Free error text after the colon still stays out.
-->
