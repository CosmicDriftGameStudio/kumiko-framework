---
"@cosmicdrift/kumiko-bundled-features": patch
---

The WhatsApp client reports `connection_lost` when the connection broke after the request may have been sent; `unreachable` now means the message certainly did not go out.

<!-- kumiko-changes
feature: channel-whatsapp
type: fix
title: A broken connection is no longer reported as unreachable
detail: A dropped connection was reported as unreachable, although Meta may already have accepted the message. It is now connection_lost; unreachable is kept for failures that happen before anything is sent.
migration: If you branch exhaustively over the codes of WhatsappSendFailure, add "connection_lost". If you resend after "unreachable", do not blindly resend after "connection_lost", because the message may have arrived.
-->
