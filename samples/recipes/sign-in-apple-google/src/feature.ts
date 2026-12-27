import {
  AuthHandlers,
  createAuthEmailPasswordFeature,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password";
import {
  type AppleProviderOptions,
  AuthExternalIdentityHandlers,
  createAuthExternalIdentityFeature,
  type ExternalIdentityProviderOptions,
} from "@cosmicdrift/kumiko-bundled-features/auth-external-identity";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";

// Your app's bundle id (Apple) and OAuth client id (Google).
export const APPLE_AUDIENCE = "com.example.app";
export const GOOGLE_AUDIENCE = "example.apps.googleusercontent.com";

export function signInFeatures(options: {
  readonly tenantId: TenantId;
  /**
   * Team id, key id and .p8 content of your Sign in with Apple key. Pass a function that reads the
   * environment: it is called at server start, which fails and names a missing value.
   */
  readonly appleRevocation: AppleProviderOptions["revocation"];
  /** Only tests set this; without it the providers' published signing keys are used. */
  readonly keys?: ExternalIdentityProviderOptions["keys"];
}) {
  const { tenantId, keys, appleRevocation } = options;
  return [
    createConfigFeature(),
    createUserFeature(),
    createTenantFeature(),
    createAuthEmailPasswordFeature(),
    createAuthExternalIdentityFeature({
      // Deleting an account or unlinking Apple revokes the sign-in at Apple by itself.
      apple: { audiences: [APPLE_AUDIENCE], keys, revocation: appleRevocation },
      google: { audiences: [GOOGLE_AUDIENCE], keys },
      newAccountTenantId: tenantId,
      newAccountRoles: ["User"],
      guests: true,
    }),
  ];
}

// Without the sessionExchangeHandlers entries a verified token yields no session.
export const signInAuthConfig = {
  membershipQuery: "tenant:query:memberships",
  loginHandler: AuthHandlers.login,
  sessionExchangeHandlers: {
    apple: AuthExternalIdentityHandlers.signIn,
    google: AuthExternalIdentityHandlers.signIn,
  },
};
