---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Locale packages can load their texts on demand. A web app opts in with `localeDeOnDemandClient()` from `@cosmicdrift/kumiko-locale-de/on-demand` (likewise `es`, `fr`, `it`); `/web` is unchanged.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Locale packages can load their texts on demand
detail: New entry `@cosmicdrift/kumiko-locale-<x>/on-demand` with `locale<X>OnDemandClient()` for web surfaces. The texts arrive as their own chunk once the language is active, and the first render waits for that chunk. `/web` is unchanged and remains the way for React Native.
-->
