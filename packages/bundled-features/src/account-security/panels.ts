import type {
  DashboardPanelDefinition,
  DashboardPanelRow,
  DashboardPanelVisibility,
  DashboardScreenPanel,
} from "@cosmicdrift/kumiko-types/screen";
import {
  AuthMfaQueries,
  MFA_DISABLE_EMAIL_SCREEN_ID,
  MFA_DISABLE_SCREEN_ID,
  MFA_ENABLE_EMAIL_SCREEN_ID,
  MFA_ENABLE_SCREEN_ID,
  MFA_REGENERATE_RECOVERY_SCREEN_ID,
  type MfaFactor,
} from "../auth-mfa/index.ts";
import {
  AUTH_PASSKEY_MINE_SCREEN_QN,
  AuthPasskeyQueries,
  PASSKEY_ADD_PANEL_COMPONENT,
} from "../auth-passkey/contract.ts";
import {
  ACCOUNT_SECURITY_ACTION_KEYS,
  ACCOUNT_SECURITY_MFA_PANEL_TITLE_KEY,
  ACCOUNT_SECURITY_MFA_STATUS_APP_KEY,
  ACCOUNT_SECURITY_MFA_STATUS_EMAIL_KEY,
  ACCOUNT_SECURITY_MFA_STATUS_OFF_KEY,
  ACCOUNT_SECURITY_PASSKEYS_PANEL_TITLE_KEY,
  ACCOUNT_SECURITY_PASSKEYS_STATUS_NONE_KEY,
  ACCOUNT_SECURITY_PASSKEYS_STATUS_ON_KEY,
  ACCOUNT_SECURITY_RECOVERY_PANEL_TITLE_KEY,
} from "./web/constants.ts";

export const accountSecurityMfaStatusVisibility = {
  query: AuthMfaQueries.status,
  field: "enabled",
} as const;

const accountSecurityMfaMethodVisibility = {
  query: AuthMfaQueries.status,
  field: "method",
} as const;

type RowHead = {
  readonly collapsed: DashboardPanelRow;
  readonly label: string;
  readonly statusBadge?: DashboardScreenPanel["statusBadge"];
};

export function rowHead(
  row: string,
  actionLabel: string,
  label: string,
  badgeLabel?: string,
  tone: "ok" | "muted" = "ok",
  hint?: string,
): RowHead {
  return {
    collapsed: { row, actionLabel, ...(hint !== undefined && { hint }) },
    label,
    ...(badgeLabel !== undefined && { statusBadge: { label: badgeLabel, tone } }),
  };
}

function withWayLabel(head: RowHead, wayLabel: string): RowHead {
  return { ...head, collapsed: { ...head.collapsed, wayLabel } };
}

export function screenPanel(
  id: string,
  screen: string,
  head: RowHead | { readonly collapsed: DashboardPanelRow },
  visibleWhen?: DashboardPanelVisibility,
): DashboardScreenPanel {
  return {
    kind: "screen",
    chromeless: true,
    id,
    screen,
    ...(visibleWhen !== undefined && { visibleWhen }),
    ...head,
  };
}

const SECOND_STEP_ROW = "second-step";
const PASSKEY_ROW = "passkeys";

// Must mirror the `factors` the mounted auth-mfa feature was created with:
// a panel naming a screen the feature did not register fails boot.
export function mfaPanels(factors: readonly MfaFactor[]): DashboardScreenPanel[] {
  const hasTotp = factors.includes("totp");
  const hasEmail = factors.includes("email");
  const off = { ...accountSecurityMfaStatusVisibility, eq: false };
  const totpOn = hasEmail
    ? { ...accountSecurityMfaMethodVisibility, eq: "totp" }
    : { ...accountSecurityMfaStatusVisibility, eq: true };
  const mfaScreen = (screenId: string) => `auth-mfa:screen:${screenId}`;
  const enableHead = rowHead(
    SECOND_STEP_ROW,
    ACCOUNT_SECURITY_ACTION_KEYS.enable,
    ACCOUNT_SECURITY_MFA_PANEL_TITLE_KEY,
    ACCOUNT_SECURITY_MFA_STATUS_OFF_KEY,
    "muted",
    "account-security:panel.mfa.hintOff",
  );
  const disableHead = (badgeLabel: string) =>
    rowHead(
      SECOND_STEP_ROW,
      ACCOUNT_SECURITY_ACTION_KEYS.disable,
      ACCOUNT_SECURITY_MFA_PANEL_TITLE_KEY,
      badgeLabel,
      "ok",
      "account-security:panel.mfa.hintOn",
    );
  return [
    ...(hasTotp
      ? [
          screenPanel(
            "mfa-enable",
            mfaScreen(MFA_ENABLE_SCREEN_ID),
            withWayLabel(enableHead, "account-security:panel.mfa.wayApp"),
            off,
          ),
        ]
      : []),
    // With both factors the mail way opens in the same row, below the app way.
    ...(hasEmail
      ? [
          screenPanel(
            "mfa-enable-email",
            mfaScreen(MFA_ENABLE_EMAIL_SCREEN_ID),
            hasTotp
              ? {
                  collapsed: {
                    row: SECOND_STEP_ROW,
                    wayLabel: "account-security:panel.mfa.wayEmail",
                  },
                }
              : enableHead,
            off,
          ),
        ]
      : []),
    ...(hasTotp
      ? [
          screenPanel(
            "mfa-disable",
            mfaScreen(MFA_DISABLE_SCREEN_ID),
            disableHead(ACCOUNT_SECURITY_MFA_STATUS_APP_KEY),
            totpOn,
          ),
        ]
      : []),
    ...(hasEmail
      ? [
          screenPanel(
            "mfa-disable-email",
            mfaScreen(MFA_DISABLE_EMAIL_SCREEN_ID),
            disableHead(ACCOUNT_SECURITY_MFA_STATUS_EMAIL_KEY),
            { ...accountSecurityMfaMethodVisibility, eq: "email" },
          ),
        ]
      : []),
    ...(hasTotp
      ? [
          screenPanel(
            "mfa-regenerate",
            mfaScreen(MFA_REGENERATE_RECOVERY_SCREEN_ID),
            rowHead(
              "recovery-codes",
              ACCOUNT_SECURITY_ACTION_KEYS.newCodes,
              ACCOUNT_SECURITY_RECOVERY_PANEL_TITLE_KEY,
              undefined,
              "ok",
              "account-security:panel.recovery.hint",
            ),
            totpOn,
          ),
        ]
      : []),
  ];
}

// The add button is a custom panel because registering a passkey calls navigator.credentials.
export function passkeyPanels(hasPasskey: boolean): DashboardPanelDefinition[] {
  if (!hasPasskey) return [];
  const registered = { query: AuthPasskeyQueries.status, field: "enabled" } as const;
  const head = (actionLabel: string, badgeLabel: string, tone: "ok" | "muted") =>
    rowHead(
      PASSKEY_ROW,
      actionLabel,
      ACCOUNT_SECURITY_PASSKEYS_PANEL_TITLE_KEY,
      badgeLabel,
      tone,
      "account-security:panel.passkeys.hint",
    );
  return [
    screenPanel(
      "passkeys-none",
      AUTH_PASSKEY_MINE_SCREEN_QN,
      head(ACCOUNT_SECURITY_ACTION_KEYS.add, ACCOUNT_SECURITY_PASSKEYS_STATUS_NONE_KEY, "muted"),
      { ...registered, eq: false },
    ),
    screenPanel(
      "passkeys",
      AUTH_PASSKEY_MINE_SCREEN_QN,
      head(ACCOUNT_SECURITY_ACTION_KEYS.manage, ACCOUNT_SECURITY_PASSKEYS_STATUS_ON_KEY, "ok"),
      { ...registered, eq: true },
    ),
    {
      kind: "custom",
      id: "passkey-add",
      collapsed: { row: PASSKEY_ROW },
      component: {
        react: { __component: PASSKEY_ADD_PANEL_COMPONENT },
        native: { hint: "account-security:panel.passkeyAdd.nativeHint" },
      },
    },
  ];
}
