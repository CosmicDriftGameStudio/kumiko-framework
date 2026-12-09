import {
  type AccessRule,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import type { NavIconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import type {
  DashboardPanelDefinition,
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
  mfaFactorsFromFeature,
} from "../auth-mfa/index.ts";
import {
  AUTH_PASSKEY_MINE_SCREEN_QN,
  PASSKEY_ADD_PANEL_COMPONENT,
} from "../auth-passkey/contract.ts";
import { SESSION_MINE_SCREEN_ID } from "../sessions/index.ts";
import {
  ACCOUNT_SECURITY_FEATURE,
  ACCOUNT_SECURITY_MFA_PANEL_TITLE_KEY,
  ACCOUNT_SECURITY_MFA_STATUS_APP_KEY,
  ACCOUNT_SECURITY_MFA_STATUS_EMAIL_KEY,
  ACCOUNT_SECURITY_NAV_LABEL,
  ACCOUNT_SECURITY_SCREEN_ID,
  ACCOUNT_SECURITY_SCREEN_QN,
} from "./web/constants.ts";
import { ACCOUNT_SECURITY_I18N } from "./web/i18n.ts";

export interface AccountSecurityNavOptions {
  readonly order?: number;
  readonly parent?: string;
  readonly icon?: NavIconKey;
}

export interface AccountSecurityFeatureOptions {
  // Who may open the dashboard. The embedded auth-mfa and sessions screens keep
  // their own handler access, so narrowing here only hides the entry point.
  readonly access?: AccessRule;
  // Without a nav entry the screen stays dormant: apps reach it from a user
  // menu or profile link instead of the sidebar.
  readonly nav?: AccountSecurityNavOptions;
  // The mounted auth-mfa feature: its `factors` decide which MFA panels exist, so they
  // cannot drift from the feature. Without it the dashboard assumes ["totp"].
  readonly authMfa?: FeatureDefinition;
  // The mounted auth-passkey feature: its presence adds the passkey list and the add
  // button. Without it the dashboard shows no passkey panels.
  readonly authPasskey?: FeatureDefinition;
}

const DEFAULT_ACCESS: AccessRule = {
  openToAll: { reason: "signed-in users manage their own account security" },
};

const DEFAULT_NAV_ORDER = 90;
const DEFAULT_NAV_ICON: NavIconKey = "user";

export const accountSecurityMfaStatusVisibility = {
  query: AuthMfaQueries.status,
  field: "enabled",
} as const;

const accountSecurityMfaMethodVisibility = {
  query: AuthMfaQueries.status,
  field: "method",
} as const;

function screenPanel(
  id: string,
  screenId: string,
  visibleWhen: DashboardPanelVisibility,
  statusBadgeLabel?: string,
): DashboardScreenPanel {
  return {
    kind: "screen",
    chromeless: true,
    id,
    screen: `auth-mfa:screen:${screenId}`,
    visibleWhen,
    ...(statusBadgeLabel !== undefined && {
      label: ACCOUNT_SECURITY_MFA_PANEL_TITLE_KEY,
      statusBadge: { label: statusBadgeLabel, tone: "ok" as const },
    }),
  };
}

// Must mirror the `factors` the mounted auth-mfa feature was created with:
// a panel naming a screen the feature did not register fails boot.
function mfaPanels(factors: readonly MfaFactor[]): DashboardScreenPanel[] {
  const hasTotp = factors.includes("totp");
  const hasEmail = factors.includes("email");
  const off = { ...accountSecurityMfaStatusVisibility, eq: false };
  const totpOn = hasEmail
    ? { ...accountSecurityMfaMethodVisibility, eq: "totp" }
    : { ...accountSecurityMfaStatusVisibility, eq: true };
  return [
    ...(hasTotp ? [screenPanel("mfa-enable", MFA_ENABLE_SCREEN_ID, off)] : []),
    ...(hasEmail ? [screenPanel("mfa-enable-email", MFA_ENABLE_EMAIL_SCREEN_ID, off)] : []),
    ...(hasTotp
      ? [
          screenPanel("mfa-regenerate", MFA_REGENERATE_RECOVERY_SCREEN_ID, totpOn),
          screenPanel(
            "mfa-disable",
            MFA_DISABLE_SCREEN_ID,
            totpOn,
            ACCOUNT_SECURITY_MFA_STATUS_APP_KEY,
          ),
        ]
      : []),
    ...(hasEmail
      ? [
          screenPanel(
            "mfa-disable-email",
            MFA_DISABLE_EMAIL_SCREEN_ID,
            { ...accountSecurityMfaMethodVisibility, eq: "email" },
            ACCOUNT_SECURITY_MFA_STATUS_EMAIL_KEY,
          ),
        ]
      : []),
  ];
}

// The add button is a custom panel because registering a passkey calls navigator.credentials.
function passkeyPanels(hasPasskey: boolean): DashboardPanelDefinition[] {
  if (!hasPasskey) return [];
  return [
    {
      kind: "screen",
      chromeless: true,
      id: "passkeys",
      screen: AUTH_PASSKEY_MINE_SCREEN_QN,
    },
    {
      kind: "custom",
      id: "passkey-add",
      component: {
        react: { __component: PASSKEY_ADD_PANEL_COMPONENT },
        native: { hint: "account-security:panel.passkeyAdd.nativeHint" },
      },
    },
  ];
}

export function createAccountSecurityFeature(
  options: AccountSecurityFeatureOptions = {},
): FeatureDefinition {
  const { access = DEFAULT_ACCESS, nav, authMfa, authPasskey } = options;
  const mfaFactors = (authMfa && mfaFactorsFromFeature(authMfa)) ?? ["totp"];
  return defineFeature(ACCOUNT_SECURITY_FEATURE, (r) => {
    r.describe(
      "Self-service account dashboard: MFA enrollment, recovery codes and the user's own sessions, composed from the auth-mfa and sessions screens.",
    );
    r.requires({ features: ["sessions"] });
    r.requires({ features: ["auth-mfa"] });
    r.translations({ keys: ACCOUNT_SECURITY_I18N });

    r.screen({
      id: ACCOUNT_SECURITY_SCREEN_ID,
      type: "dashboard",
      access,
      dormant: nav === undefined,
      panels: [
        ...mfaPanels(mfaFactors),
        ...passkeyPanels(authPasskey !== undefined),
        {
          kind: "screen",
          chromeless: true,
          id: "sessions",
          screen: `sessions:screen:${SESSION_MINE_SCREEN_ID}`,
        },
      ],
    });

    if (nav !== undefined) {
      // Explicit property assignments: the feature-AST parser reads neither
      // `??`, shorthand properties nor a conditional spread, and the boot validator treats
      // `parent: undefined` as a top-level entry.
      const {
        order: navOrder = DEFAULT_NAV_ORDER,
        parent: navParent,
        icon: navIcon = DEFAULT_NAV_ICON,
      } = nav;
      r.nav({
        id: ACCOUNT_SECURITY_SCREEN_ID,
        label: ACCOUNT_SECURITY_NAV_LABEL,
        icon: navIcon,
        screen: ACCOUNT_SECURITY_SCREEN_QN,
        order: navOrder,
        parent: navParent,
      });
    }
  });
}
