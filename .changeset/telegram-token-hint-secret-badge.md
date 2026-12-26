---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The credentials screen shows a status badge only while a value is missing, and the Telegram bot token hint says where the token comes from and that all Telegram chats use it. The translation key `config.secrets.saved` is gone.

<!-- kumiko-changes
feature: secrets
type: improvement
title: Credentials show a badge only while a value is missing
detail: The "Saved" badge and its key config.secrets.saved are gone. The Telegram bot token has a clearer hint.
-->
