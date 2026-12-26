import {
  type AccessRule,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import type { NavIconKey } from "@cosmicdrift/kumiko-types/nav-icon";
import { mfaFactorsFromFeature } from "../auth-mfa/index.ts";
import { SESSION_MINE_SCREEN_ID } from "../sessions/index.ts";
import { mfaPanels, passkeyPanels, rowHead, screenPanel } from "./panels.ts";
import {
  ACCOUNT_SECURITY_ACTION_KEYS,
  ACCOUNT_SECURITY_FEATURE,
  ACCOUNT_SECURITY_NAV_LABEL,
  ACCOUNT_SECURITY_PASSWORD_PANEL_TITLE_KEY,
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
  // Adds the password row. Only for apps whose auth-email-password offers password login:
  // that is what registers the embedded screen, and boot fails without it.
  readonly passwordChange?: boolean;
}

const DEFAULT_ACCESS: AccessRule = {
  openToAll: { reason: "signed-in users manage their own account security" },
};

const DEFAULT_NAV_ORDER = 90;
const DEFAULT_NAV_ICON: NavIconKey = "user";

export function createAccountSecurityFeature(
  options: AccountSecurityFeatureOptions = {},
): FeatureDefinition {
  const { access = DEFAULT_ACCESS, nav, authMfa, authPasskey, passwordChange } = options;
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
        // Devices first: the setup forms below would push the list out of sight.
        {
          kind: "screen",
          chromeless: true,
          id: "sessions",
          screen: `sessions:screen:${SESSION_MINE_SCREEN_ID}`,
        },
        ...(passwordChange === true
          ? [
              screenPanel(
                "password",
                "auth-email-password:screen:change-password",
                rowHead(
                  "password",
                  ACCOUNT_SECURITY_ACTION_KEYS.change,
                  ACCOUNT_SECURITY_PASSWORD_PANEL_TITLE_KEY,
                  undefined,
                  "ok",
                  "account-security:panel.password.hint",
                ),
              ),
            ]
          : []),
        ...mfaPanels(mfaFactors),
        ...passkeyPanels(authPasskey !== undefined),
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
