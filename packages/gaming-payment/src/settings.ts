import { isPlainObject, parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";

/** All three or none. Every field is named so that a forgotten variable cannot hide. */
export type AppleApiSettings = {
  readonly keyId: string | undefined;
  readonly issuerId: string | undefined;
  /** Content of the .p8 key; newlines may be written as `\n`. */
  readonly privateKey: string | undefined;
};

export type AppleApiCredentials = {
  readonly keyId: string;
  readonly issuerId: string;
  readonly privateKey: string;
};

export type AppleStoreSettings = {
  readonly bundleId: string;
  /** The numeric app id from App Store Connect. */
  readonly appAppleId: number;
  /** App Store Server API key; needed for subscriptions, rechecks and the refund job. */
  readonly api?: AppleApiSettings | undefined;
};

export type GoogleStoreSettings = {
  readonly packageName: string;
  /** JSON of a service account with access to the Android Publisher API; unset: no Google Play. */
  readonly serviceAccountJson: string | undefined;
};

export type StoreSettings = {
  readonly apple?: AppleStoreSettings | undefined;
  readonly google?: GoogleStoreSettings | undefined;
  /**
   * Whether sandbox and test purchases are accepted; no default. Apple's App Review and TestFlight
   * buy in the sandbox against the production server.
   */
  readonly acceptSandbox: boolean;
};

/** The value, or a function that reads it when the app starts, so importing needs no environment. */
export type StartSetting<T> = T | (() => T);

export function once<T>(create: () => T): () => T {
  let made: { readonly value: T } | undefined;
  return () => {
    made ??= { value: create() };
    return made.value;
  };
}

const invalid = (problem: string) => new Error(`Store settings: ${problem}`);

/** Undefined without any credential; throws on a partial set. Names fields, never values. */
export function appleCredentialsOf(apple: AppleStoreSettings): AppleApiCredentials | undefined {
  const { keyId, issuerId, privateKey } = apple.api ?? {};
  if (keyId && issuerId && privateKey) return { keyId, issuerId, privateKey };
  if (!keyId && !issuerId && !privateKey) return undefined;
  const missing = Object.entries({ keyId, issuerId, privateKey })
    .filter(([, value]) => !value)
    .map(([name]) => `apple.api.${name}`);
  throw invalid(`incomplete Apple API credentials, missing ${missing.join(", ")}`);
}

export function assertStoreSettings({ apple, google, acceptSandbox }: StoreSettings): void {
  if (typeof acceptSandbox !== "boolean") throw invalid("acceptSandbox must be true or false");
  if (apple) {
    if (!apple.bundleId) throw invalid("apple.bundleId is empty");
    if (!Number.isInteger(apple.appAppleId) || apple.appAppleId <= 0) {
      throw invalid("apple.appAppleId is not an app id");
    }
  }
  if (!google) return;
  if (!google.packageName) throw invalid("google.packageName is empty");
  if (!google.serviceAccountJson) return;
  const account = parseJsonSafe<unknown>(google.serviceAccountJson, null);
  if (!isPlainObject(account) || !account["client_email"] || !account["private_key"]) {
    throw invalid(
      "google.serviceAccountJson is not a service account with client_email and private_key",
    );
  }
}
