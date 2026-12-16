---
"@cosmicdrift/kumiko-bundled-features": patch
---

`pushDeviceUserIds(db, tenantId)` names the members who have a push device, so a job checks only people a push can reach.

<!-- kumiko-changes
feature: channel-push
type: improvement
title: pushDeviceUserIds lists the members of a tenant who have a push device
detail: `pushDeviceUserIds(db, tenantId)` returns the ids of the members with at least one registered device as a set. A job that decides per member who gets a push can skip everyone a push cannot reach.
affects: pushDeviceUserIds
migration: None.
-->
