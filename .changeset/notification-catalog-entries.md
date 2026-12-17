---
"@cosmicdrift/kumiko-bundled-features": patch
---

The bundled notifications declare a catalog entry, and the mail-series state is exported and erased per person.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Bundled notifications carry a catalog entry
detail: Sign-in codes and links, password, unlock, verification and invite mails, the MFA and passkey codes and notices, admin-reset, the contract mails of billing-foundation, the data-rights mails and the tenant-inactivity warning are kind `security`: they reach the person whatever the settings or an address unsubscribe say, by email only. Helpdesk replies, confirmations and acknowledgements, the waitlist mails and the token alert are kind `notice`; replies to requests can be switched off per email. The helpdesk test message is an `alarm` on Telegram. Each entry carries a time to live (10 minutes for codes, 60 for links, up to 7 days for notices and contract mails); a queued mail older than that is not sent.
migration: Bundled notifications now go out only over the channels in their entry. admin-reset and the data-rights mails were sent with `to` and no channel list and could reach other channels as well; they are email only now. An app that sent a bundled notification over another channel adds its own notification.
-->

<!-- kumiko-changes
feature: lifecycle-mails
type: improvement
title: Mail series state is exported and erased per person
detail: `lifecycle-mails` registers `EXT_USER_DATA` for `store_lifecycle_mail_step`. The export lists step, status and time of the person in the tenant; the delete hook removes their rows. The rows of other owners stay.
migration: None. Before, the rows were removed only with the tenant.
-->
