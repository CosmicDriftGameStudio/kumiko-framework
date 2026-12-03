import {
  type ActionFormScreenDefinition,
  access,
  createReferenceField,
  i18nKey,
  type SecretMintScreenDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { MEMBERS_SCREEN_ID, TENANT_FEATURE } from "../tenant/index.ts";
import {
  AuthMfaHandlers,
  MFA_ADMIN_RESET_SCREEN_ID,
  MFA_DISABLE_EMAIL_SCREEN_ID,
  MFA_DISABLE_SCREEN_ID,
  MFA_ENABLE_EMAIL_SCREEN_ID,
  MFA_ENABLE_SCREEN_ID,
  MFA_REGENERATE_RECOVERY_SCREEN_ID,
} from "./web/constants.ts";

const MEMBERS_SCREEN_QN = `${TENANT_FEATURE}:screen:${MEMBERS_SCREEN_ID}`;

// Declarative TOTP-enrollment screen: mint (no input) -> reveal QR/secret/
// recovery-codes -> confirm with a 6-digit code. `setupToken` is carried
// from the mint payload into the confirm payload but never listed in
// `reveal.fields` — it is threaded through, not shown.
export const mfaEnableScreen: SecretMintScreenDefinition = {
  id: MFA_ENABLE_SCREEN_ID,
  type: "secretMint",
  handler: AuthMfaHandlers.enableStart,
  fields: {},
  layout: { sections: [] },
  submitLabel: i18nKey("mfa.enable.start"),
  access: {
    openToAll: {
      reason:
        "each signed-in user may enroll their own account in MFA, mirroring the enable-start handler",
    },
  },
  // Reached only via a direct link from account settings, never from a
  // list — no nav area to resolve in isolation.
  dormant: true,
  description: "auth-mfa.screen.auth-mfa-enable.subtitle",
  reveal: {
    title: i18nKey("mfa.enable.reveal.title"),
    warning: i18nKey("mfa.enable.reveal.warning"),
    acknowledge: i18nKey("mfa.enable.reveal.savedCodes"),
    fields: [
      {
        field: "otpauthUri",
        label: i18nKey("mfa.enable.reveal.qr"),
        display: "qr",
        copyable: false,
      },
      {
        field: "totpSecret",
        label: i18nKey("mfa.enable.reveal.secret"),
        display: "code",
        copyable: true,
      },
      {
        field: "recoveryCodes",
        label: i18nKey("mfa.enable.reveal.recoveryCodes"),
        display: "list",
        copyable: true,
      },
    ],
  },
  confirm: {
    handler: AuthMfaHandlers.enableConfirm,
    fields: {
      code: {
        type: "text",
        required: true,
        minLength: 6,
        maxLength: 6,
        autoComplete: "one-time-code",
      },
    },
    layout: { sections: [{ fields: ["code"] }] },
    carry: ["setupToken"],
    submitLabel: i18nKey("mfa.enable.confirm.submit"),
    doneMessage: i18nKey("mfa.enable.confirm.done"),
  },
};

// Either a 6-digit TOTP code or a 9-char recovery code proves possession —
// same bounds as the disable/regenerate-recovery handler schemas.
const possessionCodeField = { type: "text", required: true, minLength: 6, maxLength: 9 } as const;

export const mfaDisableScreen: ActionFormScreenDefinition = {
  id: MFA_DISABLE_SCREEN_ID,
  type: "actionForm",
  handler: AuthMfaHandlers.disable,
  fields: { code: possessionCodeField },
  layout: { sections: [{ fields: ["code"] }] },
  submitLabel: i18nKey("mfa.disable.submit"),
  submitStyle: "danger",
  successMessage: i18nKey("mfa.disable.done"),
  // The used code is spent; clearing it keeps the form from looking like it still waits.
  resetOnSuccess: true,
  cancelTarget: false,
  access: {
    openToAll: {
      reason: "each signed-in user may turn off their own MFA, mirroring the disable handler",
    },
  },
  // Reached only via a direct link from account settings, never from a
  // list — no nav area to resolve in isolation.
  dormant: true,
  description: "auth-mfa.screen.auth-mfa-disable.subtitle",
};

export const mfaRegenerateRecoveryScreen: SecretMintScreenDefinition = {
  id: MFA_REGENERATE_RECOVERY_SCREEN_ID,
  type: "secretMint",
  handler: AuthMfaHandlers.regenerateRecovery,
  fields: { code: possessionCodeField },
  layout: { sections: [{ fields: ["code"] }] },
  submitLabel: i18nKey("mfa.regenerate.submit"),
  cancelTarget: false,
  access: {
    openToAll: {
      reason:
        "each signed-in user may regenerate their own recovery codes, mirroring the regenerate-recovery handler",
    },
  },
  // Reached only via a direct link from account settings, never from a
  // list — no nav area to resolve in isolation.
  dormant: true,
  description: "auth-mfa.screen.auth-mfa-regenerate-recovery.subtitle",
  reveal: {
    title: i18nKey("mfa.regenerate.reveal.title"),
    warning: i18nKey("mfa.regenerate.reveal.warning"),
    fields: [
      {
        field: "recoveryCodes",
        label: i18nKey("mfa.enable.reveal.recoveryCodes"),
        display: "list",
        copyable: true,
      },
    ],
  },
};

const mailedCodeField = {
  type: "text",
  required: true,
  minLength: 6,
  maxLength: 6,
  autoComplete: "one-time-code",
} as const;

// Same screen when the e-mail factor is offered too: the subtitle then names both ways.
export const mfaEnableScreenWithEmailHint: SecretMintScreenDefinition = {
  ...mfaEnableScreen,
  description: "auth-mfa.screen.auth-mfa-enable.subtitleWithEmail",
};

// Start mails a code (no input), the reveal card names the masked address, the
// confirm step takes the code; requestId is threaded through, never shown.
export const mfaEnableEmailScreen: SecretMintScreenDefinition = {
  id: MFA_ENABLE_EMAIL_SCREEN_ID,
  type: "secretMint",
  handler: AuthMfaHandlers.enableEmailStart,
  fields: {},
  layout: { sections: [] },
  submitLabel: i18nKey("mfa.enableEmail.start"),
  access: {
    openToAll: {
      reason:
        "each signed-in user may enroll their own account in the e-mail factor, mirroring the enable-email-start handler",
    },
  },
  dormant: true,
  description: "auth-mfa.screen.auth-mfa-enable-email.subtitle",
  reveal: {
    title: i18nKey("mfa.enableEmail.reveal.title"),
    warning: i18nKey("mfa.enableEmail.reveal.hint"),
    fields: [
      {
        field: "maskedEmail",
        label: i18nKey("mfa.email.reveal.sentTo"),
        display: "code",
        copyable: false,
      },
    ],
  },
  confirm: {
    handler: AuthMfaHandlers.enableEmailConfirm,
    fields: { code: mailedCodeField },
    layout: { sections: [{ fields: ["code"] }] },
    carry: ["requestId"],
    submitLabel: i18nKey("mfa.enable.confirm.submit"),
    doneMessage: i18nKey("mfa.enableEmail.done"),
  },
};

export const mfaDisableEmailScreen: SecretMintScreenDefinition = {
  id: MFA_DISABLE_EMAIL_SCREEN_ID,
  type: "secretMint",
  handler: AuthMfaHandlers.disableEmailStart,
  fields: {},
  layout: { sections: [] },
  submitLabel: i18nKey("mfa.disableEmail.start"),
  submitStyle: "secondary",
  cancelTarget: false,
  access: {
    openToAll: {
      reason:
        "each signed-in user may turn off their own e-mail factor, mirroring the disable-email handlers",
    },
  },
  dormant: true,
  description: "auth-mfa.screen.auth-mfa-disable-email.subtitle",
  reveal: {
    title: i18nKey("mfa.disableEmail.reveal.title"),
    warning: i18nKey("mfa.disableEmail.reveal.hint"),
    fields: [
      {
        field: "maskedEmail",
        label: i18nKey("mfa.email.reveal.sentTo"),
        display: "code",
        copyable: false,
      },
    ],
  },
  confirm: {
    handler: AuthMfaHandlers.disableEmailConfirm,
    fields: { code: mailedCodeField },
    layout: { sections: [{ fields: ["code"] }] },
    carry: ["requestId"],
    submitLabel: i18nKey("mfa.disable.submit"),
    doneMessage: i18nKey("mfa.disable.done"),
  },
};

// Opened from a row of the tenant members list (`memberRowActions`), which hands over the row's userId; the form shows the person's display name, never the id or an email.
export const mfaAdminResetScreen: ActionFormScreenDefinition = {
  id: MFA_ADMIN_RESET_SCREEN_ID,
  type: "actionForm",
  handler: AuthMfaHandlers.adminReset,
  fields: {
    userId: createReferenceField({
      entity: "user:user",
      labelField: "displayName",
      required: true,
    }),
    currentPassword: { type: "text", required: true, format: "password", sensitive: true },
    mfaCode: {
      type: "text",
      required: true,
      minLength: 6,
      maxLength: 9,
      autoComplete: "one-time-code",
    },
  },
  layout: {
    sections: [
      {
        fields: [{ field: "userId", readOnly: true }, "currentPassword", "mfaCode"],
      },
    ],
  },
  valueDisplay: "text",
  submitLabel: i18nKey("mfa.adminReset.submit"),
  submitStyle: "danger",
  successMessage: i18nKey("mfa.adminReset.done"),
  resetOnSuccess: true,
  cancelTarget: MEMBERS_SCREEN_QN,
  access: { roles: access.admin },
  dormant: true,
  description: "auth-mfa.screen.auth-mfa-admin-reset.subtitle",
};
