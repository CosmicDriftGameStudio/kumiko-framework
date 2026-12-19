---
"@cosmicdrift/kumiko-bundled-features": patch
---

`sendButtons` of the WhatsApp channel takes an optional `headerImageLink`: the image appears above the text and the reply buttons, in one message.

<!-- kumiko-changes
feature: channel-whatsapp
type: improvement
title: Reply-button messages with an image
detail: A message with reply buttons could not carry a picture, so apps sent a bare link or a second message. sendButtons now accepts headerImageLink (https, JPEG or PNG) and Meta shows the image above the text in the same bubble.
migration: None.
-->
