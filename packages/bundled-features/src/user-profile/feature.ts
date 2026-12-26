import {
  defineFeature,
  type FeatureDefinition,
  i18nKey,
} from "@cosmicdrift/kumiko-framework/engine";
import { changeEmailWrite } from "./handlers/change-email.write.ts";
import {
  CHANGE_EMAIL_SECTION_EXTENSION_NAME,
  CHANGE_PASSWORD_SECTION_EXTENSION_NAME,
  PROFILE_SCREEN_ID,
  UserDataRightsHandlers,
  UserProfileForeignScreens,
  UserProfileQueries,
} from "./web/constants.ts";

export type UserProfileFeatureOptions = {
  /** Default true. false drops the change-email handler and the email
   *  section — for apps whose login email is managed elsewhere (SSO, admin-set). */
  readonly allowEmailChange?: boolean;
  /** Default false. true adds a header action opening the account-security screen,
   *  which offers MFA enable or disable by the user's status; needs the
   *  account-security feature mounted. */
  readonly linkAccountSecurity?: boolean;
  /** Default true. false hides the "Delete account" button, for apps that mount
   *  user-data-rights with `selfService: false`; cancelling a pending deletion stays. */
  readonly accountDeletionRequest?: boolean;
};

export function createUserProfileFeature(options?: UserProfileFeatureOptions): FeatureDefinition {
  const allowEmailChange = options?.allowEmailChange ?? true;
  const linkAccountSecurity = options?.linkAccountSecurity ?? false;
  const accountDeletionRequest = options?.accountDeletionRequest ?? true;
  return defineFeature("user-profile", (r) => {
    r.describe(
      'Self-service account page (fw#2312: declarative `projectionDetail` bound to the signed-in user\'s own `me` row) plus its `change-email` write handler (needs a recent sign-in and a free address, then mails a link to the new address; the old one stays until the signed-in owner opens that link, which takes the `emailChange` or `emailVerification` option of `auth-email-password`, without them the section is hidden; opt out with `allowEmailChange: false`, which drops handler and section). Change-password and change-email stay custom `EditExtensionSection` components (re-auth flows a declarative action can\'t express); account deletion (user-data-rights request/cancel with grace period) is declarative fields + actions. Apps place the screen (id "profile") in their logged-in area via r.nav — no `type: "custom"` / `__component` registration needed on the app side anymore. Requires `user`, `auth-email-password`, `user-data-rights`, and `user-data-rights-defaults` (so the GDPR boot-validator finds export/delete hooks for `user`\'s PII fields once user-data-rights is mounted).',
    );
    r.uiHints({
      displayLabel: "User Profile · Self-Service",
      category: "identity",
      recommended: true,
    });
    r.requires({ features: ["user"] });
    r.requires({ features: ["auth-email-password"] });
    r.requires({ features: ["user-data-rights"] });
    r.requires({ features: ["user-data-rights-defaults"] });
    if (linkAccountSecurity) r.requires({ features: ["account-security"] });

    const handlers = allowEmailChange ? { changeEmail: r.writeHandler(changeEmailWrite) } : {};

    // Boot-validator requires a "screen:<id>.title" key per r.screen(), plus
    // one entry per i18nKey()-marked dot-form label below — kept inline (not
    // imported from ./i18n) so feature.ts, part of the server barrel, stays
    // importable from a server-only sample without a jsx tsconfig (i18n.ts
    // pulls @cosmicdrift/kumiko-renderer's types, see index.ts). Values are
    // duplicated in i18n.ts's client bundle.
    r.translations({
      keys: {
        "screen:profile.title": { en: "Profile" },
        "profile.screen.profile.subtitle": {
          en: "Change your password or email, or request account deletion.",
        },
        "profile.screen.profile.subtitleWithoutDeletion": { en: "Change your password or email." },
        "profile.email.title": { en: "Email address" },
        "profile.email.nativeHint": { en: "You change your email address on the web." },
        "profile.password.title": { en: "Password" },
        "profile.password.nativeHint": {
          en: "You change your password under Account or on the web.",
        },
        "profile.danger.title": { en: "Delete account" },
        "profile.danger.explainer": {
          en: "Your account will be permanently deleted after a grace period. Until then you can cancel the deletion at any time.",
        },
        "profile.danger.gracePeriodEnd": { en: "Deletion date" },
        "profile.danger.delete": { en: "Delete account" },
        "profile.danger.dialogDescription": {
          en: "After the grace period your data will be permanently deleted. Until then you can cancel.",
        },
        "profile.danger.cancelDeletion": { en: "Cancel deletion" },
        "profile.mfa.open": { en: "Manage two-step verification" },
      },
    });

    // Self-service account screen: change-email/change-password stay
    // self-persisting extension sections (re-auth, own dispatcher writes —
    // contributesToFormSubmit omitted since projectionDetail has no form
    // submit of its own, see the boot-validator's check for that). Deletion
    // is declarative fields + actions, same split as user-data-rights'
    // privacy-center screen (../user-data-rights/feature.ts) which this
    // mirrors 1:1 for the confirm/visible semantics. access is openToAll
    // because no app role name is portable; the per-user handlers enforce
    // auth server-side.
    r.screen({
      id: PROFILE_SCREEN_ID,
      type: "projectionDetail",
      query: UserProfileQueries.me,
      singleton: true,
      access: {
        openToAll: {
          reason:
            "each signed-in user manages only their own profile: change-email/password " +
            "re-authenticate the caller, and deletion request/cancel act on the caller's " +
            "own userId; no app role name is portable enough to gate this",
        },
      },
      // Self-service settings-area screen, placed by the consuming app's own
      // r.nav() (see samples/apps/use-all-bundled's screens-feature.ts).
      dormant: true,
      description: accountDeletionRequest
        ? "profile.screen.profile.subtitle"
        : "profile.screen.profile.subtitleWithoutDeletion",
      fieldLabels: {
        gracePeriodEnd: i18nKey("profile.danger.gracePeriodEnd"),
      },
      layout: {
        sections: [
          ...(allowEmailChange
            ? [
                {
                  kind: "extension" as const,
                  title: i18nKey("profile.email.title"),
                  component: {
                    react: { __component: CHANGE_EMAIL_SECTION_EXTENSION_NAME },
                    native: { hint: "profile.email.nativeHint", valueField: "email" },
                  },
                  entityName: "user",
                },
              ]
            : []),
          {
            kind: "extension",
            title: i18nKey("profile.password.title"),
            component: {
              react: { __component: CHANGE_PASSWORD_SECTION_EXTENSION_NAME },
              // The native account page has its own password row; installed apps without this flag keep the box.
              native: { hint: "profile.password.nativeHint", masked: true, hideInNativeApp: true },
            },
            entityName: "user",
          },
          {
            title: i18nKey("profile.danger.title"),
            description: i18nKey("profile.danger.explainer"),
            // Without self-service deletion the zone only exists to cancel a request an admin started.
            ...(!accountDeletionRequest && {
              visibleWhen: { field: "status" as const, eq: "deletionRequested" },
            }),
            // gracePeriodEnd is only meaningful once a deletion is actually
            // pending — hide it instead of showing an empty date when status
            // isn't deletionRequested (same rule as privacy-center).
            fields: [
              {
                field: "gracePeriodEnd",
                renderer: { format: "date" as const },
                visible: { field: "status", eq: "deletionRequested" },
              },
            ],
          },
        ],
      },
      actions: [
        ...(linkAccountSecurity
          ? [
              {
                kind: "navigate" as const,
                id: "open-account-security",
                label: i18nKey("profile.mfa.open"),
                screen: UserProfileForeignScreens.accountSecurity,
                icon: "shield-check" as const,
                style: "secondary" as const,
              },
            ]
          : []),
        ...(accountDeletionRequest
          ? [
              {
                id: "request-deletion",
                label: i18nKey("profile.danger.delete"),
                handler: UserDataRightsHandlers.requestDeletion,
                confirm: i18nKey("profile.danger.dialogDescription"),
                visible: { field: "status" as const, ne: "deletionRequested" },
                style: "danger" as const,
              },
            ]
          : []),
        {
          id: "cancel-deletion",
          label: i18nKey("profile.danger.cancelDeletion"),
          handler: UserDataRightsHandlers.cancelDeletion,
          visible: { field: "status", eq: "deletionRequested" },
          style: "secondary",
          // Declared: the id's last segment ("deletion") would otherwise resolve to the destructive trash icon.
          icon: "x",
        },
      ],
    });

    return { handlers };
  });
}
