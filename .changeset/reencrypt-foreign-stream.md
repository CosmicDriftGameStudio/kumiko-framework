---
"@cosmicdrift/kumiko-bundled-features": patch
---

The master key rotation moves every encrypted value or counts it as failed.

<!-- kumiko-changes
feature: config
type: fix
title: The master key rotation no longer skips system values that an operator set from another tenant
detail: `config:job:reencrypt` left an encrypted system-scope value under the old master key when a SystemAdmin had set it from a session in their own tenant, and reported neither a migration nor a failure. The job now moves these rows, existing ones included. `config:write:set` and `config:write:reset` write their events under the tenant the value belongs to, so for system-scope values the audit entry and the live update appear under the system tenant instead of the operator's tenant. The rotation jobs of config, secrets and auth-mfa read a row again after a rejected write and count it as failed with a warning unless it is already under the current key or was deleted meanwhile.
migration: Before you remove an old master key, run `config:job:reencrypt`, `secrets:job:rotate` and `auth-mfa:job:reencrypt` again on this version until each reports `failed: 0` and `stoppedReason: "done"`.
-->
