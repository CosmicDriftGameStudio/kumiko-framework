import { createPrivateKey } from "node:crypto";
import {
  type HandlerContext,
  reasonProblem,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import type { WriteFailure } from "@cosmicdrift/kumiko-framework/errors";
import type { JWTVerifyGetKey } from "jose";
import type * as z from "zod";
import {
  type AppleClient,
  type AppleSend,
  type AppleSigningKey,
  createAppleClient,
} from "./apple-client.ts";
import type { ExternalIdentityProvider } from "./constants.ts";
import { remoteProviderKeys } from "./provider-keys.ts";
import {
  DEFAULT_MAX_TOKEN_AGE_SECONDS,
  type IdentityNonceRule,
  type ProviderClaims,
  type ProviderVerification,
} from "./verify-identity-token.ts";

/** A value, or a function that is called at server start, e.g. to read the environment only then. */
export type StartSetting<T> = T | (() => T);

export type ExternalIdentityProviderOptions = {
  /** Bundle ids (Apple) or OAuth client ids (Google) your apps sign in with. Empty = provider off. */
  readonly audiences: StartSetting<readonly string[]>;
  /** Replaces the provider's published signing keys, e.g. with a local key set. */
  readonly keys?: JWTVerifyGetKey;
  /**
   * "required" (default): a token that carries a nonce needs the raw value, and Apple always does.
   * "when-sent": checked only if the app sends a raw value, so a captured token can be replayed
   * while it is valid.
   */
  readonly nonce?: IdentityNonceRule;
  /** Oldest accepted token by its `iat`, default 300. A higher value widens the replay window. */
  readonly maxTokenAgeSeconds?: number;
};

export type AppleRevocationOptions =
  | (Readonly<Record<keyof AppleSigningKey, string | undefined>> & {
      /**
       * "required" (default): an Apple sign-in without the native `authorizationCode` is refused.
       * "when-sent": only while app versions that do not send it are still in use; their sign-ins
       * cannot be revoked.
       */
      readonly authorizationCode?: "required" | "when-sent";
      /** Replaces the outbound call to Apple, e.g. with a fake in tests. */
      readonly send?: AppleSend;
    })
  /** Only for an app that is not distributed through the App Store; say why. */
  | { readonly off: string };

export type AppleProviderOptions = ExternalIdentityProviderOptions & {
  /** Required while `audiences` is not empty. */
  readonly revocation?: StartSetting<AppleRevocationOptions>;
};

export type AppleRevocation = {
  readonly client: AppleClient;
  readonly codeRequired: boolean;
};

export type NewAccountProvider = ExternalIdentityProvider | "guest";

export type NewAccountDetails<TStartData> = {
  readonly provider: NewAccountProvider;
  /** Verified token claims; undefined for a guest. */
  readonly claims: ProviderClaims | undefined;
  readonly startData: TStartData | undefined;
};

// Method syntax on purpose: hooks typed for one start-data shape stay assignable to the unknown one.
export type NewAccountHooks<TStartData = unknown> = {
  /** Without it, a request that carries start data is refused. */
  readonly startDataSchema?: z.ZodType<TStartData>;
  displayName?(
    ctx: HandlerContext,
    account: NewAccountDetails<TStartData>,
  ): Promise<string | undefined> | string | undefined;
  /** Runs in the transaction that creates the account: a returned failure or a throw leaves none. */
  onCreated?(
    ctx: HandlerContext,
    account: NewAccountDetails<TStartData> & { readonly userId: string },
  ): Promise<WriteFailure | undefined> | WriteFailure | undefined;
};

export type SignedInDetails = {
  readonly userId: string;
  readonly provider: ExternalIdentityProvider;
  readonly isNewAccount: boolean;
};

export type AuthExternalIdentityOptions<TStartData = unknown> = {
  readonly apple?: AppleProviderOptions;
  readonly google?: ExternalIdentityProviderOptions;
  /** Tenant every account created by this feature joins. */
  readonly newAccountTenantId: TenantId;
  /** Membership roles of such an account in that tenant. */
  readonly newAccountRoles: readonly string[];
  /** Registers the anonymous `create-guest` handler. Requires auth-email-password. */
  readonly guests?: boolean;
  /**
   * `false` for an app whose clients never call `link` and `unlink`: both answer 404 over HTTP.
   * Your own server handlers can still dispatch `unlink`; to link, they call
   * `verifyProviderCredential` in `beforeTransaction` and then `linkIdentity`.
   */
  readonly clientLinkHandlers?: boolean;
  readonly newAccount?: NewAccountHooks<TStartData>;
  /**
   * Runs after a sign-in with a provider token, in its transaction: a throw leaves no session. A
   * returned value (JSON) is answered as `appData` by the exchange route.
   */
  onSignedIn?(ctx: HandlerContext, signIn: SignedInDetails): unknown;
  /** Sign-in with a provider token never creates an account; unknown subjects get `unknown_identity`. */
  readonly knownAccountsOnly?: boolean;
  /**
   * Lets `link` accept a session without a fresh sign-in; say why. A stolen or left-open session can
   * then attach a sign-in of its own. That one is marked: signing in with it never removes an
   * unmarked sign-in. `unlink` keeps requiring a fresh sign-in, and access tokens never link.
   */
  readonly freshSignInToLink?: { readonly off: string };
  /**
   * Asked before an account is created for an unknown subject; a returned account is mapped to the
   * subject and signed in. Match by `subject`: matching by an e-mail that is not `emailVerified`
   * hands the account to whoever typed that address. The mapping it returns must be consumed (delete
   * your own row in the same transaction), otherwise an unlinked sign-in comes back. Set
   * `linkedWithoutFreshSignIn` for a mapping of unknown origin, as with `adoptIdentity`.
   */
  findExistingUser?(
    ctx: HandlerContext,
    identity: ProviderClaims & { readonly provider: ExternalIdentityProvider },
  ): Promise<{ readonly userId: string; readonly linkedWithoutFreshSignIn?: boolean } | undefined>;
  /**
   * Addresses that may link although unconfirmed, e.g. your own synthetic guest addresses. The
   * confirmation rule stops someone from registering a stranger's address and waiting for the owner
   * to attach a sign-in, so only return true for addresses no person can register.
   */
  isTrustedUnverifiedEmail?(email: string): boolean;
  /**
   * Whether the user can still sign in without any Apple or Google identity; asked before the last
   * one is unlinked. Default: the account has a password. A wrong `true` locks the user out.
   */
  hasOtherSignInMethod?(ctx: HandlerContext, userId: string): Promise<boolean>;
};

type StartSettings = {
  readonly providers: Readonly<Record<ExternalIdentityProvider, ProviderVerification>>;
  readonly appleRevocation: AppleRevocation | undefined;
  readonly linkNeedsFreshSignIn: boolean;
};

export type ResolvedExternalIdentityOptions = Omit<
  AuthExternalIdentityOptions,
  "apple" | "google" | "guests" | "freshSignInToLink"
> &
  StartSettings & {
    readonly guests: boolean;
    /** Throws with the name of the missing or invalid setting; reading a setting does the same. */
    checkStartSettings(): void;
  };

function settingValue<T extends object>(setting: StartSetting<T>): T {
  return setting instanceof Function ? setting() : setting;
}

// The form `importPKCS8` accepts for ES256; a cut off or re-wrapped .p8 fails to parse.
function isAppleSigningKey(pem: string): boolean {
  if (!pem.includes("-----BEGIN PRIVATE KEY-----")) return false;
  try {
    return createPrivateKey(pem).asymmetricKeyDetails?.namedCurve === "prime256v1";
  } catch {
    // The parser's error is dropped: it may quote the key.
    return false;
  }
}

function resolveAppleRevocation(
  revocation: AppleRevocationOptions | undefined,
  isOn: boolean,
): AppleRevocation | undefined {
  if (revocation && "off" in revocation) {
    if (reasonProblem(revocation.off) !== undefined) {
      throw new Error(
        `auth-external-identity: apple.revocation.off needs the reason, not "${revocation.off}"`,
      );
    }
    return undefined;
  }
  const { teamId, keyId, privateKey, send, authorizationCode } = revocation ?? {};
  const usableKey =
    privateKey !== undefined && isAppleSigningKey(privateKey) ? privateKey : undefined;
  if (teamId && keyId && usableKey !== undefined) {
    return {
      client: createAppleClient({ teamId, keyId, privateKey: usableKey }, send),
      codeRequired: authorizationCode !== "when-sent",
    };
  }
  // A provider that is off needs no key.
  if (!isOn) return undefined;
  const missing = Object.entries({
    teamId,
    keyId,
    privateKey: usableKey,
  }).flatMap(([name, value]) => (value ? [] : [name]));
  throw new Error(
    `auth-external-identity: Sign in with Apple is on but apple.revocation lacks ${missing.join(", ")} (privateKey is the complete content of the .p8 file, line breaks included). Apple requires revoking the sign-in when an account is deleted; only an app outside the App Store sets apple.revocation to { off: "why" }.`,
  );
}

function resolveProvider(
  provider: ExternalIdentityProvider,
  configured: ExternalIdentityProviderOptions | undefined,
): ProviderVerification {
  const maxTokenAgeSeconds = configured?.maxTokenAgeSeconds ?? DEFAULT_MAX_TOKEN_AGE_SECONDS;
  if (!Number.isInteger(maxTokenAgeSeconds) || maxTokenAgeSeconds <= 0) {
    throw new Error("auth-external-identity: maxTokenAgeSeconds must be a positive integer");
  }
  const audiences = configured === undefined ? [] : settingValue(configured.audiences);
  return {
    audiences: audiences.filter((audience) => audience.length > 0),
    keys: configured?.keys ?? remoteProviderKeys(provider),
    nonce: configured?.nonce ?? "required",
    maxTokenAgeSeconds,
  };
}

function readStartSettings<TStartData>(
  options: AuthExternalIdentityOptions<TStartData>,
): StartSettings {
  if (options.newAccountRoles.length === 0) {
    throw new Error("auth-external-identity: newAccountRoles must name at least one role");
  }
  const { freshSignInToLink } = options;
  if (freshSignInToLink && reasonProblem(freshSignInToLink.off) !== undefined) {
    throw new Error(
      `auth-external-identity: freshSignInToLink.off needs the reason, not "${freshSignInToLink.off}"`,
    );
  }
  const providers = {
    apple: resolveProvider("apple", options.apple),
    google: resolveProvider("google", options.google),
  };
  const revocation = options.apple?.revocation;
  return {
    providers,
    appleRevocation: resolveAppleRevocation(
      revocation === undefined ? undefined : settingValue(revocation),
      providers.apple.audiences.length > 0,
    ),
    linkNeedsFreshSignIn: freshSignInToLink === undefined,
  };
}

export function resolveExternalIdentityOptions<TStartData>(
  options: AuthExternalIdentityOptions<TStartData>,
): ResolvedExternalIdentityOptions {
  const {
    apple: _apple,
    google: _google,
    freshSignInToLink: _freshSignInToLink,
    guests,
    newAccountRoles,
    ...rest
  } = options;
  // Not read here: the module that builds the feature may load without the app's secrets.
  let read: StartSettings | undefined;
  const settings = () => {
    read ??= readStartSettings(options);
    return read;
  };
  return {
    ...rest,
    newAccountRoles: [...newAccountRoles],
    guests: guests === true,
    checkStartSettings: () => {
      settings();
    },
    get providers() {
      return settings().providers;
    },
    get appleRevocation() {
      return settings().appleRevocation;
    },
    get linkNeedsFreshSignIn() {
      return settings().linkNeedsFreshSignIn;
    },
  };
}
