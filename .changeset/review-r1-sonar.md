---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-cli": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-document-designer": patch
"@cosmicdrift/kumiko-feature-ast": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-testing": patch
---

Sort string arrays with an explicit code-point comparator (`compareByCodepoint`, now shared from `@cosmicdrift/kumiko-types/compare-by-codepoint`), and bound two regex matches (search hint trimming, login email check).

<!-- kumiko-changes
feature: framework
type: improvement
title: One locale-independent string comparator for every sort
detail: `compareByCodepoint` now lives in `@cosmicdrift/kumiko-types/compare-by-codepoint` (re-exported from `@cosmicdrift/kumiko-framework/utils`) and replaces the default comparator and private copies; order is unchanged. Email plausibility checks reject input over 254 characters before matching.
-->
