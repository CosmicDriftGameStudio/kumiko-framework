---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

New `failField` helper rejects a write on a single field; handlers use it and `unprocessable` instead of building the error by hand.

<!-- kumiko-changes
feature: framework
type: improvement
title: failField rejects a write on one field
detail: `failField(path, code, i18nKey, params?)` from `@cosmicdrift/kumiko-framework/errors` returns the same WriteFailure as `writeFailure(new ValidationError({ fields: [{ path, code, i18nKey, params }] }))`. Responses of the converted handlers are unchanged.
migration: None.
-->
