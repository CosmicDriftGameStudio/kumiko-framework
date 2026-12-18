---
"@cosmicdrift/kumiko-bundled-features": patch
---

Delivery and mail feedback fixes: an inline send that fails keeps the attempt id the mail carries, an unreadable provider event is logged with its schema paths, a late "delivered" report of an older mail no longer lifts a newer address block, releasing a delivery hold records who did it, the hold texts say that messages without a catalog entry are held only when chosen one by one, and the address search index leads with the address hash.

<!-- kumiko-changes
feature: delivery
type: fix
title: Delivery feedback race, hold audit trail and address index
detail: A failed inline send is logged under the attempt id of the X-Kumiko-Attempt header. mail-feedback-scaleway logs a signed event it cannot parse (Zod paths and codes only) instead of answering silently. A delivered report lifts a block only when the mail was created after the block was set. delivery:query:holds returns releasedByUserId. The index on store_delivery_attempts is (address_hash, tenant_id, created_at). The send job declares irreversibleWithoutEntryHandler so a push device reported as unregistered is removed on the normal send path.
migration: Apps that mount delivery run `kumiko-schema generate` and ship the migration that adds the nullable column `released_by_user_id` to `read_delivery_holds` and replaces the index `store_delivery_attempts_tenant_id_address_hash_idx`.
-->
