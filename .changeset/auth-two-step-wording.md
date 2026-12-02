---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The second login step is called "two-step verification" in every user-facing text.

<!-- kumiko-changes
feature: auth-mfa
type: improvement
title: One plain name for the second login step
detail: Account panel, setup, verify, disable dialogs, success and error messages now say "Two-step verification" (de "Bestätigung in zwei Schritten", es "Verificación en dos pasos", fr "Vérification en deux étapes", it "Verifica in due passaggi") instead of "two-factor authentication". End-to-end tests that select these screens by heading or button text need the new wording.
-->
