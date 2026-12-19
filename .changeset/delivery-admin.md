---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Delivery administration: proof of a sent mail, substitutes, the sender of a workspace and defaults per role. A notification catalog entry takes `proof: { keepDays? }` (the text and full address of the mail are kept sealed per recipient for 3 years unless `keepDays` says otherwise; needs the email channel, never for marketing) and `substitute: true` (while a person is away, the notification also reaches the substitute; not for security or marketing); wrong values fail at boot with a sentence that says what to change. The delivery log opens a printable proof page; every opening of a kept text goes to the audit trail. Deleting a person removes their proofs and forgets absences naming them; deleting a tenant removes both.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Proof of sent mails, substitutes, workspace sender and defaults per role
detail: New screens "Absences" (a member for themselves, an admin for everyone) and "Sender" (name and reply address per workspace as normal config values, with a test mail to oneself; sign-in and security mails keep the app's name), and a role choice in the team defaults (of several roles or a role and everyone the stronger default wins). A substitute's copy names the absent person in the title, the mail subject and the mail footer and carries no unsubscribe link. The proof detail shows address and text only to those who may open them. New tables store_delivery_proofs and read_delivery_absences, column on_behalf_of_user_id on store_delivery_attempts, column role on read_notification_policies. The retention job keeps log lines of proof messages as long as the proof, deletes expired proofs and is registered even with attemptLogRetentionDays false. Detail screens with cards print in two columns without navigation. On a phone a field that spans several columns of a read-only grid takes the whole row. A send that failed but is still retried stays `queued` with its error in the log; only the last attempt turns it `failed`. Ending a substitution also drops the copies still waiting for the substitute.
migration: Apps that mount delivery run `kumiko-schema generate <name> --accept-event-schemas` (the event `delivery:event:attempt` has new optional fields, stored events still fit) and ship the migration that adds the tables store_delivery_proofs and read_delivery_absences, the columns on_behalf_of_user_id, on_behalf_absence_ids and role, the index store_delivery_attempts_tenant_id_recipient_id_created_at_idx and recreates the unique index of read_notification_policies with role. Existing defaults get the role empty and keep applying to everyone.
-->
