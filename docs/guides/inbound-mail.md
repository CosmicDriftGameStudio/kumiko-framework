---
status: reference
verified: 2026-10-26
evidence: "packages/bundled-features/src/inbound-mail-foundation/events.ts, quarantine.ts, sender-auth.ts, send-from-account.ts, outbound-mail.ts, content-refetch.ts, handlers/reactivate-account.write.ts, handlers/acknowledge-quarantine.write.ts, feature.ts, watch-supervisor.ts, watch-supervisor-types.ts; packages/server-runtime/src/run-worker-app.ts; packages/types/src/config.ts (catchUp); samples/apps/use-all-bundled/e2e/docs-guides.screenshots.spec.ts"
---

# Inbound mail: mailboxes, attachments, quarantine and sending

Your app can read a customer's IMAP mailbox, react to every new mail and reply from the same address.

```ts illustration {5}
import { INBOUND_MESSAGE_RECEIVED_EVENT_QN } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";

r.job({
  name: "tickets:from-mail",
  trigger: { on: INBOUND_MESSAGE_RECEIVED_EVENT_QN, catchUp: true },
  handler: async (payload, ctx) => {
    // idempotent: delivery is at least once and catchUp replays history
  },
});
```

A job is work that runs in the background; register it inside your `defineFeature`, where `r` comes from. Each new mail starts it once or more, so make it safe to repeat.

## Set up

1. Add the foundation and the IMAP provider. They need `compliance-profiles`, `tenant-lifecycle`, `secrets` and `user`. Add a file provider too, or attachments are skipped.

```ts illustration source="samples/recipes/inbound-mail-triage/src/worker.ts#features" {11,12}
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createInboundMailFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";
import { createInboundProviderImapFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-provider-imap";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";

export const features = [
  createComplianceProfilesFeature(),
  createTenantLifecycleFeature(),
  createSecretsFeature(),
  createInboundMailFoundationFeature(),
  createInboundProviderImapFeature(),
];
```

2. Start the supervisor in `wireComponents` of `runWorkerApp` with `includeBundled: true`. It fetches the mail. `registry`, `db`, `redis`, `secrets` and `lifecycle` come from that function; copy [the full worker file](#worker-file).

```ts illustration source="samples/recipes/inbound-mail-triage/src/worker.ts#start-supervisor" {9}
const supervisor = createInboundMailSupervisor({
  providerCtx: { registry, auditUserId: SYSTEM_USER_ID, ...(secrets && { secrets }) },
  db,
  dispatchWrite: (args) =>
    dispatchSystemWrite({ ...args, tenantId: args.tenantId as TenantId }),
  lock: createDistributedLock(redis, "inbound-mail:watch:"),
});
lifecycle.registerShutdownHook("inbound-mail-supervisor", () => supervisor.stop());
await supervisor.start();
```

3. React to each mail with a job, as above. An admin then [connects a mailbox](#connect-an-imap-mailbox).

<a id="worker-file"></a>

<details>
<summary>The full worker file</summary>

   ```ts illustration source="samples/recipes/inbound-mail-triage/src/worker.ts#supervisor"
   import { createInboundMailSupervisor } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";
   import { SYSTEM_USER_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
   import { createDistributedLock } from "@cosmicdrift/kumiko-framework/pipeline";
   import { runWorkerApp } from "@cosmicdrift/kumiko-server-runtime";

   await runWorkerApp({
     features,
     includeBundled: true, // config, user and tenant, the same as your API process
     wireComponents: async ({ db, redis, registry, secrets, dispatchSystemWrite, lifecycle }) => {
       const supervisor = createInboundMailSupervisor({
         providerCtx: { registry, auditUserId: SYSTEM_USER_ID, ...(secrets && { secrets }) },
         db,
         dispatchWrite: (args) =>
           dispatchSystemWrite({ ...args, tenantId: args.tenantId as TenantId }),
         lock: createDistributedLock(redis, "inbound-mail:watch:"),
       });
       lifecycle.registerShutdownHook("inbound-mail-supervisor", () => supervisor.stop());
       await supervisor.start();
     },
   });
   ```

</details>

**`catchUp: true` runs the job for the whole mail history of every tenant.** Side effects such as mails or webhooks must be safe for old events.

<a id="for-admins"></a>

## Connect an IMAP mailbox

The admin enters server, user and password. "Check and connect" signs in before saving.

![IMAP connect form with server sign-in, sending and sender check sections](/screenshots/inbound-mail/connect-imap.png)

## See the mailbox state

![Mailbox list with a failed sign-in, an active mailbox and an interrupted mailbox with quarantined mails](/screenshots/inbound-mail/accounts.png)

A failed sign-in is fixed with "Reactivate" in the row menu. Screens for reading mails and the quarantine are yours to build.

## Reply from the mailbox

Inside a handler or job: `accountId` and `received` come from the received mail, `invoiceFileId` is a file you stored.

```ts illustration {3}
import { sendMailFromAccount } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";

const sent = await sendMailFromAccount(ctx, {
  accountId,
  message: {
    to: ["mieter@example.de"],
    subject: "Re: Heating in flat 3",
    text: "We will send a technician on Thursday.",
    inReplyTo: received.messageIdHeader,
    attachmentFileIds: [invoiceFileId],
  },
});
```

## Details

<a id="what-the-framework-does-not-ship"></a>

<details>
<summary>Setup notes, and which screens the framework does not ship</summary>

1. Mount the foundation and the IMAP provider. They need `compliance-profiles`, `tenant-lifecycle`, `secrets` and `user` (`includeBundled` in step 2 adds `user`). Mount a file provider too, or attachments are skipped with `no_file_storage`.

The mailbox list, the connect and reconnect forms and the system check probe are framework screens. A message list, a message detail with attachments and a quarantine list belong to the app, because each app shows mails in its own context (a ticket, a tenant file, an invoice inbox).

</details>

<a id="react-to-mails"></a>

<a id="what-a-received-mail-carries"></a>

<a id="for-developers"></a>

<details>
<summary>What a received mail carries: fields, limits, HTML</summary>

Process mails in a job triggered by the event. `catchUp: true` also runs the job for mails that arrived before the job existed, which is what you want for a new "create a ticket from each mail" feature.

Adding `catchUp` to a running app runs the job for the whole history of every tenant. Side effects such as mails or webhooks must be safe for old events.

Every mail produces exactly one `inbound-message-received` event (`INBOUND_MESSAGE_RECEIVED_EVENT_QN`). The aggregate id is derived from the mailbox and the provider message id, so a replay by the provider lands on the same stream. Next to sender, recipients and subject (PII-encrypted) the payload has:

| Field | Content |
|---|---|
| `bodyText`, `bodyTextTruncated` | plain text body, at most 32,000 characters; longer text is cut and flagged |
| `bodyRef` | file reference to the original `.eml` (or `.html` for HTML-only mails) |
| `attachmentFileIds` | file-foundation ids, at most 50 attachments, each up to 25 MB and 50 MB per mail |
| `skippedAttachments` | attachments that were not stored, with a reason such as `too_large`, `mail_too_large` or `no_file_storage` |
| `contentState` | whether the content is complete or only a snippet was imported |
| `senderAuthentication` | SPF, DKIM and DMARC as your own mail server reported them, or `null` |

Attachments outlive the mail: apps turn them into documents, so the retention sweep never deletes them.

The HTML body is sanitized within a budget: HTML nested deeper than 1,000 levels or with more than 250,000 tags gets no `bodyHtml`, and neither does HTML over 500,000 bytes after sanitizing; the text and the original stay. An IMAP mail without a text part takes its text from the sanitized HTML, also inside `multipart/related` or `multipart/mixed`. In a `multipart/mixed` mail with an HTML part and a text part, the text covers both. Past 250,000 tags only the HTML before the 250,000th tag becomes text. The text stays empty when the HTML is nested past the limit or when the quote and list depth times the HTML length exceeds 5,000,000 characters.

When the provider delivered only a snippet (file storage was down, for example), the mail is imported anyway. A background pass fetches the content later and appends `inbound-message-content-fetched` on the same aggregate. The query `message:content` returns the current body and attachments for one mail.

</details>

<a id="quarantine"></a>

<details>
<summary>Quarantine: mails that cannot be imported</summary>

A single broken mail must not block its mailbox, and an outage of the database or file storage must not quarantine good mail. The importer therefore sorts failures:

- A mail the provider cannot parse is quarantined as `unparseable`; a mail the ingest handler rejects for good as `invalid_message`.
- Any other failure stops the batch before the cursor moves, and the mail is retried on the next poll. It counts only when a later mail of the same batch succeeded, so it is a problem of that mail and not of the system. The third counted failure quarantines it as `ingest_failed`.

A quarantined mail counts as seen and the cursor moves on. The table `store_mail_quarantine` holds ids only, no mail content. The admin's confirmation (`acknowledge-quarantine`) clears the count; confirmed entries are purged after 90 days.

The account's `lastError` names the current problem: `connection_failed`, `rate_limited`, `message_quarantined` or `file_storage_unavailable`. After three failed polls in a row the mailbox counts as degraded.

</details>

<a id="sender-authentication"></a>

<details>
<summary>Checking that a sender is real</summary>

A mail can claim any `From` address. To tell a real customer from a forgery, the mailbox reads the `Authentication-Results` header its own mail server added. Only the topmost `Authentication-Results` header is read, and only when its authserv-id equals the mailbox's `trustedAuthservId`; every header below it may come from the sender. Set the id only for a server that stamps every incoming mail: if it lets a mail through without its own header, the sender's forged header becomes the topmost one and counts as checked. Without a trusted id, without a matching header, or when the header was evaluated for another domain than the `From` domain, `senderAuthentication` is `null`.

```ts illustration
import { isSenderAuthenticated } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";

// true only when your own server reported a DMARC pass for the From domain
if (!isSenderAuthenticated(payload.senderAuthentication)) {
  return; // do not attach the mail to a customer automatically
}
```

</details>

<a id="send-from-a-mailbox"></a>

<details>
<summary>Sending: message fields, attachments, errors</summary>

`sendMailFromAccount(ctx, { accountId, message })` sends through the mailbox's own SMTP (or provider API). The message takes `to`, `cc`, `subject`, `text` or `html`, `inReplyTo` and `references` for threading, and `attachmentFileIds` (at most 10 files, 18 MB together).

A handler that renders a PDF in `beforeTransaction` can attach it without storing it first: `attachedBytes` takes `{ fileName, mimeType, data }` entries. They follow `attachmentFileIds`, count against the same limits and are not access-checked, because the caller produced them. `renderPdfBeforeTransaction` returns the bytes as `pdfBytes` when called with `keepPdfBytes: true`. In tests, the `inmemory` provider records each sent mail for `sentMailsOf(accountId)`.

A failure comes back as a write failure with a reason: `mail_send_not_configured`, `mail_send_login_rejected`, `mail_send_server_unreachable`, `mail_send_rejected`, `mail_send_invalid_message`, `mail_send_attachment_invalid` or `mail_send_attachments_too_large`. A disconnected mailbox and another user's personal mailbox are reported as not found.

</details>

<a id="the-mailbox-list"></a>

<details>
<summary>Mailbox states and confirming the quarantine</summary>

Each mailbox shows its state:

- **Active**: mail is fetched on schedule.
- **Sign-in failed**: the server rejected the stored login, usually after a password change. Nothing is fetched until the mailbox is reconnected. The Problem column stays empty here because the status already names the cause.
- **Interrupted**: fetching works, but something needs a decision, for example mails that could not be imported. The row says which problem it is.

The quarantine count shows how many mails could not be imported. "Confirm quarantine" in the row menu marks them as seen; the mailbox returns to active on its next sync.

</details>

<a id="reactivate-after-a-sign-in-error"></a>

<details>
<summary>Reactivate after a sign-in error</summary>

![Row menu of a mailbox with failed sign-in: Reactivate and Disconnect](/screenshots/inbound-mail/accounts-reconnect-menu.png)

"Reactivate" opens the connect form for the same mailbox. The name stays read-only; the admin enters the new password and clicks "Check and reconnect":

![Reconnect form for the mailbox Orders](/screenshots/inbound-mail/reconnect-imap.png)

The sign-in is checked before anything is saved. The mailbox keeps its id, so the cursor, the threads and already imported mails stay where they are, and fetching resumes where it stopped. A disconnected mailbox comes back the same way.

</details>

<details>
<summary>The three sections of the connect form, rate limit and system check</summary>

The form has three sections:

- **Server sign-in**: IMAP host, port 993, user and password.
- **Sending**: SMTP host and port, so replies leave from the same address with the same login. The form suggests 587 with STARTTLS, even when the provider lists 465/SSL.
- **Sender check**: the authserv-id of your own mail server (see [Sender authentication](#sender-authentication)). Fill it in only if that server adds an Authentication-Results header to every incoming mail; leave it empty otherwise.

"Check and connect" signs in before saving. Connecting is rate limited to 10 attempts per tenant in 10 minutes.

The system check runs one probe per connected mailbox and links a failed one back to this list; see [System check](system-check.md).

</details>
