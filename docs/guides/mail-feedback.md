---
status: reference
verified: 2026-12-17
evidence: "packages/bundled-features/src/mail-feedback-scaleway/webhook-routes.ts, sns-verify.ts, event-mapping.ts; packages/bundled-features/src/mail-feedback-scaleway/__tests__/scaleway-mail-feedback.test.ts"
---

# Mail feedback: delivered and undeliverable from Scaleway

Your delivery log shows "Delivered" or "Undeliverable" for each mail you send through Scaleway Transactional Email. Addresses that do not exist stop getting mail.

```ts illustration source="samples/recipes/mail-feedback/src/feature.ts#mail-feedback" {4}
// Pass the result as `extraRoutes`. Tests override the trusted certificate, an app passes nothing.
export const mailFeedbackRoutes = (
  trust: Pick<ScalewayMailFeedbackRouteOptions, "trustedCaPems" | "fetchCertificate"> = {},
) => createScalewayMailFeedbackRoutes({ topicArns: [MAIL_TOPIC_ARN], ...trust });
```

Pass `extraRoutes: mailFeedbackRoutes()` to your app. `createScalewayMailFeedbackRoutes` comes from `@cosmicdrift/kumiko-bundled-features/mail-feedback-scaleway`. `MAIL_TOPIC_ARN` is a constant you set to your TopicArn, `arn:scw:sns:fr-par:<project>:<topic>`.

## What you set up at Scaleway

1. Create a Topic (Topics and Events) and note its TopicArn.
2. Add an HTTPS subscription on that topic pointing to `https://<your-app>/api/mail-feedback/scaleway`. The route confirms the subscription itself.
3. Create a Transactional Email webhook on your domain that publishes to the topic, with the events `email_delivered`, `email_mailbox_not_found`, `email_dropped`, `email_blocklisted` and `email_spam`.

<a id="how-events-are-recorded"></a>

## What the log records

| Scaleway event | Recorded as | Blocks the address |
| --- | --- | --- |
| `email_delivered` | delivered | no |
| `email_mailbox_not_found` | undeliverable | yes |
| `email_dropped` | undeliverable | no (can be a content or policy rejection) |
| `email_blocklisted`, mailbox not found | undeliverable | yes |
| `email_blocklisted`, mailbox full | mailbox full | no |
| `email_spam` | spam | no |

## How you know it works

Send a mail to an address that exists. Within a minute its entry in the delivery log changes to "Delivered". A mail to a made-up mailbox on a real domain turns "Undeliverable" and the address stops receiving mail. A request without a valid signature gets 401 and leaves no trace in the log.

## Details

<a id="what-goes-into-the-app"></a>

<details>
<summary>Import path, which messages are accepted and the rate limit</summary>

Scaleway Transactional Email reports what happened to each mail through "Topics and Events". The route below receives those events and records them against the delivery attempt, so the delivery log shows "Delivered" or "Undeliverable".

`MAIL_TOPIC_ARN` is your TopicArn, `arn:scw:sns:fr-par:<project>:<topic>`, and the app passes `extraRoutes: mailFeedbackRoutes()`. The [mail feedback sample](../../samples/recipes/mail-feedback/) sends a mail, delivers a signed report and shows that the address gets no more mail.

Import it from `@cosmicdrift/kumiko-bundled-features/mail-feedback-scaleway`. Only topics listed in `topicArns` are accepted: any Scaleway customer can publish validly signed messages to a topic of their own, so a signature alone does not prove the message is yours. The signing certificate must also chain to Scaleway's CA, be downloaded from Scaleway's own host and the message must be at most 24 hours old.

The route accepts 6000 requests per minute from one sender address, since Scaleway delivers from few addresses; change it with `requestsPerMinutePerIp`.

The mail is matched to its delivery attempt by the `x-kumiko-attempt` header the mail channel adds. Events without it are answered 200 and ignored.

Other events are answered 200 and ignored. If recording fails the route answers 500 and Scaleway delivers again.

</details>
