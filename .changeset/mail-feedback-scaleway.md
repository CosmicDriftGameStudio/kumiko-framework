---
"@cosmicdrift/kumiko-bundled-features": patch
---

New `@cosmicdrift/kumiko-bundled-features/mail-feedback-scaleway`: `createScalewayMailFeedbackRoutes({ topicArns })` for `extraRoutes` takes the delivery events Scaleway Transactional Email publishes through Topics and Events and records them as delivered, undeliverable, mailbox full or spam in the delivery log. Only topics listed in `topicArns` are accepted, and the signing certificate must chain to Scaleway's CA.

<!-- kumiko-changes
feature: mail-feedback-scaleway
type: improvement
title: Scaleway mail delivery events reach the delivery log
detail: `createScalewayMailFeedbackRoutes({ topicArns })` mounts `POST /api/mail-feedback/scaleway`. It answers the topic subscription handshake, verifies each message's signature against Scaleway's CA chain, rejects every topic not listed in `topicArns` and maps the events `email_delivered`, `email_mailbox_not_found`, `email_dropped`, `email_blocklisted` and `email_spam` onto `delivery:write:record-mail-feedback`, using the `x-kumiko-attempt` mail header to find the delivery attempt.
migration: None. To use it, pass the route list as `extraRoutes` and register the topic, subscription and webhook at Scaleway as described in docs/guides/mail-feedback.md.
-->
