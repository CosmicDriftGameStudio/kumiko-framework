// One invite link for a whole group: whoever opens it asks with name and email, an
// administrator lets them in, and the invitation mail leads to an ordinary membership.
//
// Mount it next to `createTenantFeature({ joinLink: true })` and configure `anonymousAccess`,
// because the person asking has no account yet.

import { createAuthEmailPasswordFeature } from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import { createAuthJoinLinkFeature } from "@cosmicdrift/kumiko-bundled-features/auth-join-link";

export function joinLinkFeatures(hmacSecret: string) {
  return [
    // #region join-link
    createAuthEmailPasswordFeature({
      // With "code" next to "password" an invitation is accepted without choosing a password.
      loginMethods: ["code", "password"],
      invite: { tokenTtlMinutes: 7 * 24 * 60, appUrl: "https://app.example.eu/invite" },
    }),
    createAuthJoinLinkFeature({ hmacSecret }),
    // #endregion join-link
  ];
}
