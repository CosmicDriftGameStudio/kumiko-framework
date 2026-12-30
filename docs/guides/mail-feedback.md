---
status: reference
verified: 2026-12-17
evidence: "packages/bundled-features/src/mail-feedback-scaleway/webhook-routes.ts, sns-verify.ts, event-mapping.ts; packages/bundled-features/src/mail-feedback-scaleway/__tests__/scaleway-mail-feedback.test.ts"
---

# Mail feedback: delivered and undeliverable from Scaleway

Scaleway Transactional Email reports what happened to each mail through "Topics and Events". The route below receives those events and records them against the delivery attempt, so the delivery log shows "Delivered" or "Undeliverable".

## What you set up at Scaleway

1. Create a Topic (Topics and Events) and note its TopicArn.
2. Add an HTTPS subscription on that topic pointing to `https://<your-app>/api/mail-feedback/scaleway`. The route confirms the subscription itself.
3. Create a Transactional Email webhook on your domain that publishes to the topic, with the events `email_delivered`, `email_mailbox_not_found`, `email_dropped`, `email_blocklisted` and `email_spam`.

## What goes into the app

```ts illustration source="samples/recipes/mail-feedback/src/feature.ts#mail-feedback"
// Pass the result as `extraRoutes`. Tests override the trusted certificate, an app passes nothing.
export const mailFeedbackRoutes = (
  trust: Pick<ScalewayMailFeedbackRouteOptions, "trustedCaPems" | "fetchCertificate"> = {},
) => createScalewayMailFeedbackRoutes({ topicArns: [MAIL_TOPIC_ARN], ...trust });
```

`MAIL_TOPIC_ARN` is your TopicArn, `arn:scw:sns:fr-par:<project>:<topic>`, and the app passes `extraRoutes: mailFeedbackRoutes()`. The [mail feedback sample](../../samples/recipes/mail-feedback/) sends a mail, delivers a signed report and shows that the address gets no more mail.

Import it from `@cosmicdrift/kumiko-bundled-features/mail-feedback-scaleway`. Only topics listed in `topicArns` are accepted: any Scaleway customer can publish validly signed messages to a topic of their own, so a signature alone does not prove the message is yours. The signing certificate must also chain to Scaleway's CA, be downloaded from Scaleway's own host and the message must be at most 24 hours old.

The route accepts 6000 requests per minute from one sender address, since Scaleway delivers from few addresses; change it with `requestsPerMinutePerIp`.

The mail is matched to its delivery attempt by the `x-kumiko-attempt` header the mail channel adds. Events without it are answered 200 and ignored.

## How events are recorded

| Scaleway event | Recorded as | Blocks the address |
| --- | --- | --- |
| `email_delivered` | delivered | no |
| `email_mailbox_not_found` | undeliverable | yes |
| `email_dropped` | undeliverable | no (can be a content or policy rejection) |
| `email_blocklisted`, mailbox not found | undeliverable | yes |
| `email_blocklisted`, mailbox full | mailbox full | no |
| `email_spam` | spam | no |

Other events are answered 200 and ignored. If recording fails the route answers 500 and Scaleway delivers again.

## How you know it works

Send a mail to an address that exists. Within a minute its entry in the delivery log changes to "Delivered". A mail to a made-up mailbox on a real domain turns "Undeliverable" and the address stops receiving mail. A request without a valid signature gets 401 and leaves no trace in the log.
