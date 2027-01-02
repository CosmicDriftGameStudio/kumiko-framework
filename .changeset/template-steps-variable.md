---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

`templateVariable.steps()` declares the list of reached steps a `data-steps` block reads.

<!-- kumiko-changes
feature: template-resolver
type: improvement
title: Notifications can pass the list of reached steps
detail: A steps variable takes one stage key or a non-empty list of them, the last one being the current step. Only data-steps may use it, {{name}} as text is a validation error. Text variables keep working in data-steps.
-->
