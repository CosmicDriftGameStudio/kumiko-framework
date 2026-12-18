---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

Foundation for the delivery administration. A notification catalog entry takes `proof: { keepDays? }` (the text of the mail is kept per recipient for 3 years unless `keepDays` says otherwise; needs the email channel, never for marketing) and `substitute: true` (not for security or marketing); wrong values fail at boot with a sentence that says what to change. New tables `store_delivery_proofs` (sealed text, deleted with the person's key and when `keepUntil` passes) and `read_delivery_absences`. The attempt event and log row carry the optional `onBehalfOfUserId`. Team defaults carry a `role` (empty = everyone); the readers see only the rows without a role. The attempt-log retention job keeps log lines of proof messages as long as the proof and is registered even with `attemptLogRetentionDays: false`, so proof texts still expire. Deleting a person removes their proofs and forgets absences naming them; deleting a tenant removes proofs and absences.

<!-- kumiko-changes
feature: delivery
type: improvement
title: Foundation for proofs, substitutes and defaults per role
detail: NotificationCatalogEntry gains proof and substitute (validated at boot), the helper proofKeepDaysOf and DEFAULT_PROOF_KEEP_DAYS (1095). New tables store_delivery_proofs and read_delivery_absences (entity delivery-absence, pure function isAbsenceActive), column on_behalf_of_user_id on store_delivery_attempts, column role on read_notification_policies with a unique index that includes it, and an index on store_delivery_attempts (tenant_id, recipient_id, created_at). runAttemptLogRetention groups by period (security 1095 days, proof keepDays, the longer of those and the app period) and the job also deletes expired proofs.
affects: createDeliveryFeature, NotificationCatalogEntry
migration: Apps that mount delivery run `kumiko-schema generate` and ship the migration that adds the tables store_delivery_proofs and read_delivery_absences, the columns on_behalf_of_user_id and role, the index store_delivery_attempts_tenant_id_recipient_id_created_at_idx and recreates the unique index of read_notification_policies with role. Existing defaults get the role empty and keep applying.
-->
