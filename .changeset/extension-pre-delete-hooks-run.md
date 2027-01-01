---
"@cosmicdrift/kumiko-framework": patch
---

`hooks.preDelete` of a registrar extension (`r.extendsRegistrar(name, { hooks })`) now runs. It was registered for a phase the delete pipeline never reads, so a delete guard built as an extension silently let the row go. It runs in the delete's transaction like every other `preDelete` hook: throwing keeps the row, also on a cascading delete.

<!-- kumiko-changes
feature: framework
type: fix
title: preDelete hooks of registrar extensions now run
detail: A preDelete hook contributed through r.extendsRegistrar was never executed. It now runs in the delete transaction, and a throw keeps the row, also when the delete cascades from a parent.
-->
