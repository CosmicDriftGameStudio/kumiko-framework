---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

billing-foundation applies a provider tier change even when usage exceeds the plan, and flags it.

<!-- kumiko-changes
feature: billing-foundation
type: fix
title: Over-limit tier is applied and shown as a warning
detail: A tier the provider already applied stays in effect when the stock exceeds its cap; the process-event handler logs a warning and billing:query:plans returns currentTier.overLimitReasons, derived live from the stock (no stored status). The billing plans panel shows a warning banner.
-->
