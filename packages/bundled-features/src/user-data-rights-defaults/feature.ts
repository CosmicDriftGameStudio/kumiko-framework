import {
  defineFeature,
  EXT_USER_DATA,
  EXT_USER_DATA_ORDER,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { apiTokenDeleteHook, apiTokenExportHook } from "./hooks/api-token.userdata-hook.ts";
import {
  broadcastRecipientDeleteHook,
  broadcastRecipientExportHook,
} from "./hooks/broadcast-recipient.userdata-hook.ts";
import {
  configValueDeleteHook,
  configValueExportHook,
} from "./hooks/config-value.userdata-hook.ts";
import {
  deliveryAbsenceDeleteHook,
  deliveryAbsenceExportHook,
} from "./hooks/delivery-absence.userdata-hook.ts";
import {
  deliveryAttemptDeleteHook,
  deliveryAttemptExportHook,
} from "./hooks/delivery-attempt.userdata-hook.ts";
import {
  deliveryCollectedItemDeleteHook,
  deliveryCollectedItemExportHook,
} from "./hooks/delivery-collected-item.userdata-hook.ts";
import {
  addressBlockDeleteHook,
  addressBlockExportHook,
  deliveryHoldDeleteHook,
  deliveryHoldExportHook,
} from "./hooks/delivery-operator.userdata-hook.ts";
import {
  deliveryProofDeleteHook,
  deliveryProofExportHook,
} from "./hooks/delivery-proof.userdata-hook.ts";
import {
  deliveryQuietHoursDeleteHook,
  deliveryQuietHoursExportHook,
} from "./hooks/delivery-quiet-hours.userdata-hook.ts";
import {
  downloadAttemptDeleteHook,
  downloadAttemptExportHook,
} from "./hooks/download-attempt.userdata-hook.ts";
import {
  exportDownloadTokenDeleteHook,
  exportDownloadTokenExportHook,
} from "./hooks/export-download-token.userdata-hook.ts";
import { featureMounted } from "./hooks/feature-mounted.ts";
import { fileRefDeleteHook, fileRefExportHook } from "./hooks/file-ref.userdata-hook.ts";
import {
  inAppMessageDeleteHook,
  inAppMessageExportHook,
} from "./hooks/in-app-message.userdata-hook.ts";
import { jobRunDeleteHook, jobRunExportHook } from "./hooks/job-run.userdata-hook.ts";
import {
  notificationPolicyDeleteHook,
  notificationPolicyExportHook,
} from "./hooks/notification-policy.userdata-hook.ts";
import {
  notificationPreferenceDeleteHook,
  notificationPreferenceExportHook,
} from "./hooks/notification-preference.userdata-hook.ts";
import {
  eraseLeftoverInvitationKeys,
  tenantInvitationDeleteHook,
  tenantInvitationExportHook,
} from "./hooks/tenant-invitation.userdata-hook.ts";
import { userDeleteHook, userExportHook } from "./hooks/user.userdata-hook.ts";
import {
  userSessionDeleteHook,
  userSessionExportHook,
} from "./hooks/user-session.userdata-hook.ts";

// user-data-rights-defaults — Default hooks for the core entities
// `user` and `fileRef`.
//
// Architectural decision: bundles the EXT_USER_DATA hooks for core entities that have no
// bundled-features owner (the framework fileRef among them); EXT_USER_DATA is framework-owned,
// so this feature only requires user-data-rights to keep the bundle opt-out.
//
// App authors can omit this feature if they want to register custom hooks
// instead (for example, "anonymize should hard-delete the user row" — an
// app-specific compliance decision). The default implementation covers 95%
// of apps.
//
// This follows the file-foundation + file-provider-s3 pattern (separate
// plugin features): user/files do not define their own hooks because that
// would create circular requires.
// Binary storage for the fileRef delete-hook is resolved at run time from the
// mounted file-foundation via ctx.buildStorageProvider (injected by the forget
// orchestrator) — no provider is captured here, so a single app-wide store and
// per-tenant stores both work, and forget deletes from the same store upload +
// export use. See hooks/file-ref.userdata-hook.ts.
export function createUserDataRightsDefaultsFeature(): FeatureDefinition {
  return defineFeature("user-data-rights-defaults", (r) => {
    r.describe(
      "Registers ready-made `EXT_USER_DATA` export and delete hooks for the bundled entities that hold per-user data: `user` (delete strategy sets email to `deleted-<id>@anonymized.invalid`, nulls `passwordHash`, sets status to `Deleted`; anonymize strategy sets email to `anonymized-<id>@anonymized.invalid` without touching `passwordHash`), `fileRef` (delete removes both the DB row and the storage binary), plus — gated on the source feature being mounted — `user-session` (ip/userAgent, hard-delete), `api-token` (hard-delete = revoke), `in-app-message` (hard-delete), `tenant-invitation` (invitee email forgotten/pseudonymized and its key destroyed, inviter link severed), `notification-preference`, `notification-policy` (only the name of the person who set it is removed; the team default stays), `delivery-hold` and `notification-address-block` (only the id of the operator who set, released or lifted is removed), `delivery-collected-item` (notifications waiting for the collected mail: hard-delete, their log rows end as `recipient_deleted`; the export lists type and time, the sealed content is omitted), `delivery-quiet-hours` (the person's own quiet hours, hard-delete), `delivery-proof` (the stored text of mails sent to the person is deleted, the log line stays) and `delivery-absence` (absences of the person, or naming them as substitute, are forgotten; the name of who entered one is removed), `broadcast-recipient` (the row stays with its outcome, the person's id is replaced) and user-scoped `config-value` (purged via the forget verb), plus export-only hooks for the events-only aggregates `delivery-attempt` (recipientAddress) and `job-run` (payload) whose erasure runs via crypto-shredding, `export-download-token` (download audit of the user's export links: issue and expiry time, use count, last source IP and user agent; delete purges the rows via the forget verb), and `download-attempt` (rejected export-download attempts of the user: result, path, source IP, user agent, time; delete purges the user's own attempts via the forget verb, token-path rows without an owner expire by retention). Mount this alongside `user-data-rights` for standard GDPR compliance; omit it only if your app needs custom anonymization logic for these entities.",
    );
    r.uiHints({
      displayLabel: "User Data Rights · Default Hooks",
      category: "compliance",
      recommended: false,
    });
    r.requires({ features: ["user", "files", "user-data-rights"] });
    // Optional sources: hooks are registered unconditionally but each one
    // no-ops at runtime when its source feature isn't mounted (see
    // hooks/feature-mounted.ts) — the export runner has no per-hook
    // try/catch, so a query against a missing table would kill the job.
    r.optionalRequires({
      features: [
        "sessions",
        "personal-access-tokens",
        "channel-in-app",
        "tenant",
        "delivery",
        "broadcasts",
        "config",
        "jobs",
      ],
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "user",
      export: userExportHook,
      delete: userDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "fileRef",
      export: fileRefExportHook,
      delete: fileRefDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "user-session",
      export: userSessionExportHook,
      delete: userSessionDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "api-token",
      export: apiTokenExportHook,
      delete: apiTokenDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "in-app-message",
      export: inAppMessageExportHook,
      delete: inAppMessageDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "delivery-collected-item",
      export: deliveryCollectedItemExportHook,
      delete: deliveryCollectedItemDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "delivery-proof",
      export: deliveryProofExportHook,
      delete: deliveryProofDeleteHook,
    });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "delivery-quiet-hours",
      export: deliveryQuietHoursExportHook,
      delete: deliveryQuietHoursDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "broadcast-recipient",
      export: broadcastRecipientExportHook,
      delete: broadcastRecipientDeleteHook,
      order: EXT_USER_DATA_ORDER.REDACT_BEFORE_OWNER,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "delivery-absence",
      export: deliveryAbsenceExportHook,
      delete: deliveryAbsenceDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "tenant-invitation",
      export: tenantInvitationExportHook,
      delete: tenantInvitationDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "notification-preference",
      export: notificationPreferenceExportHook,
      delete: notificationPreferenceDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "notification-policy",
      export: notificationPolicyExportHook,
      delete: notificationPolicyDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "delivery-hold",
      export: deliveryHoldExportHook,
      delete: deliveryHoldDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "notification-address-block",
      export: addressBlockExportHook,
      delete: addressBlockDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "config-value",
      export: configValueExportHook,
      delete: configValueDeleteHook,
    });

    // Events-only aggregates: export reads the projected rows, the
    // delete hooks are deliberate no-ops — erasure happens via crypto-
    // shredding (forget erases the user's DEK; recipientAddress / job
    // payload become unreadable in events AND rows).
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "delivery-attempt",
      export: deliveryAttemptExportHook,
      delete: deliveryAttemptDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "download-attempt",
      export: downloadAttemptExportHook,
      delete: downloadAttemptDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "export-download-token",
      export: exportDownloadTokenExportHook,
      delete: exportDownloadTokenDeleteHook,
    });

    r.applyExtension({
      name: EXT_USER_DATA,
      entity: "job-run",
      export: jobRunExportHook,
      delete: jobRunDeleteHook,
    });

    r.job({
      name: "erase-keys-of-forgotten-invitations",
      trigger: { manual: true },
      runOnBoot: true,
      perTenant: true,
      includeSystemTenant: true,
      retries: 3,
      irreversibleWithoutEntryHandler: "high-risk-or-cron-pipeline",
      handler: async (_payload, ctx) => {
        // skip: tenant not mounted — its table doesn't exist, no invitation was ever erased.
        if (!featureMounted(ctx, "tenant")) return;
        const erasedKeys = await eraseLeftoverInvitationKeys(ctx.db);
        ctx.obs.log.info(
          `[user-data-rights-defaults:erase-keys-of-forgotten-invitations] destroyed ${erasedKeys} leftover keys`,
        );
      },
    });
  });
}
