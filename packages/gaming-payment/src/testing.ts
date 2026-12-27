import { isPlainObject } from "@cosmicdrift/kumiko-framework/utils";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { GooglePushVerification } from "./google-push.ts";
import type { StoreSettings } from "./settings.ts";

const fieldOf = (value: unknown, key: string): unknown =>
  isPlainObject(value) ? value[key] : undefined;

/**
 * For a test of the game: throws when the server's store ids differ from the app's `app.json`
 * (with or without the `expo` wrapper).
 */
export function assertStoreSettingsMatchAppJson(settings: StoreSettings, appJson: unknown): void {
  const app = fieldOf(appJson, "expo") ?? appJson;
  const checks = [
    [
      "apple.bundleId",
      "ios.bundleIdentifier",
      settings.apple?.bundleId,
      fieldOf(fieldOf(app, "ios"), "bundleIdentifier"),
    ],
    [
      "google.packageName",
      "android.package",
      settings.google?.packageName,
      fieldOf(fieldOf(app, "android"), "package"),
    ],
  ] as const;
  const wrong = checks
    .filter(([, , configured, inApp]) => configured !== undefined && configured !== inApp)
    .map(
      ([setting, key, configured, inApp]) =>
        `${setting} is "${configured}" but app.json ${key} is ${JSON.stringify(inApp) ?? "missing"}`,
    );
  if (wrong.length > 0) throw new Error(wrong.join("; "));
}

export type GooglePushTestSigner = {
  /** For `createStorePurchaseServer`: the check runs for real, against this signer's key. */
  readonly googlePush: GooglePushVerification;
  /** The `Authorization` header of a push; `claims` overrides what Google would have signed. */
  readonly authorization: (claims?: Readonly<Record<string, unknown>>) => Promise<string>;
};

export async function createGooglePushTestSigner(): Promise<GooglePushTestSigner> {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const audience = "https://example.test/purchases";
  const serviceAccountEmail = "push@example.iam.gserviceaccount.com";
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" };
  return {
    googlePush: { audience, serviceAccountEmail, keys: createLocalJWKSet({ keys: [jwk] }) },
    authorization: async (claims) => {
      const signed = await new SignJWT({
        iss: "https://accounts.google.com",
        aud: audience,
        email: serviceAccountEmail,
        email_verified: true,
        ...claims,
      })
        .setProtectedHeader({ alg: "RS256", kid: "test" })
        .setExpirationTime("5m")
        .sign(privateKey);
      return `Bearer ${signed}`;
    },
  };
}
