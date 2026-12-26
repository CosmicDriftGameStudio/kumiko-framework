---
"@cosmicdrift/kumiko-ai-agent": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Default texts say "credentials" instead of "secrets" and "AI assistant" instead of "agent" in all languages. Keys and routes are unchanged.

German texts say "Wiederherstellungscode" instead of "Recovery-Code", and delivery log and proof call the customer column "Firma".

<!-- kumiko-changes
feature: secrets
type: improvement
title: Screens say "credentials" and "AI assistant" instead of "secrets" and "agent"
detail: Only texts changed. Apps that want their own word, for tenant too, override the key in their client translations.
-->
