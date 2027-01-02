---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

A timestamp field can name its start field with `notBefore`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: A timestamp field can name the field it must not precede
detail: notBefore on a timestamp field names another timestamp field of the same entity or actionForm. The picker gets that value as its lower bound and submitting an earlier value shows an error at the field. Boot fails on a wrong name and on fields with locatedBy. An unchanged stored pair does not block a save. The server does not check it, the write handler still has to.
-->
