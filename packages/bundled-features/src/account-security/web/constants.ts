export const ACCOUNT_SECURITY_FEATURE = "account-security";
export const ACCOUNT_SECURITY_SCREEN_ID = "account-security";
export const ACCOUNT_SECURITY_SCREEN_QN = `${ACCOUNT_SECURITY_FEATURE}:screen:${ACCOUNT_SECURITY_SCREEN_ID}`;
export const ACCOUNT_SECURITY_SCREEN_TITLE_KEY = `screen:${ACCOUNT_SECURITY_SCREEN_ID}.title`;
export const ACCOUNT_SECURITY_NAV_LABEL = `${ACCOUNT_SECURITY_FEATURE}:nav.accountSecurity`;
export const ACCOUNT_SECURITY_MFA_PANEL_TITLE_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.mfa.title`;
export const ACCOUNT_SECURITY_MFA_STATUS_EMAIL_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.mfa.statusEmail`;
export const ACCOUNT_SECURITY_MFA_STATUS_APP_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.mfa.statusApp`;
export const ACCOUNT_SECURITY_MFA_STATUS_OFF_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.mfa.statusOff`;
export const ACCOUNT_SECURITY_PASSWORD_PANEL_TITLE_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.password.title`;
export const ACCOUNT_SECURITY_RECOVERY_PANEL_TITLE_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.recovery.title`;
export const ACCOUNT_SECURITY_PASSKEYS_PANEL_TITLE_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.passkeys.title`;
export const ACCOUNT_SECURITY_PASSKEYS_STATUS_NONE_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.passkeys.statusNone`;
export const ACCOUNT_SECURITY_PASSKEYS_STATUS_ON_KEY = `${ACCOUNT_SECURITY_FEATURE}:panel.passkeys.statusOn`;
export const ACCOUNT_SECURITY_ACTION_KEYS = {
  change: `${ACCOUNT_SECURITY_FEATURE}:action.change`,
  enable: `${ACCOUNT_SECURITY_FEATURE}:action.enable`,
  disable: `${ACCOUNT_SECURITY_FEATURE}:action.disable`,
  newCodes: `${ACCOUNT_SECURITY_FEATURE}:action.newCodes`,
  add: `${ACCOUNT_SECURITY_FEATURE}:action.add`,
  manage: `${ACCOUNT_SECURITY_FEATURE}:action.manage`,
} as const;
