// Browser passkey sign-in on the native WebAuthn JSON API. Shared by the React client and the
// static login entry, so it may import only pure modules: no renderer, no React, no barrels.

import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  failureFromErrorField,
  type LoginFailure,
  parseRetryAfterSeconds,
} from "../../auth-foundation/web/index.ts";

const LOGIN_OPTIONS_PATH = "/api/auth/passkey/login-options";
const LOGIN_VERIFY_PATH = "/api/auth/passkey/login-verify";

export type PasskeyResult<TData> =
  | { readonly kind: "success"; readonly data: TData }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failure"; readonly error: LoginFailure };

export type SignInWithPasskeyOptions = {
  /** Autofill mode: the browser offers passkeys in a username field's autofill list. */
  readonly conditional?: boolean;
  readonly signal?: AbortSignal;
};

export type PasskeySession = {
  readonly token: string;
  readonly user: {
    readonly id: string;
    readonly tenantId: string;
    readonly roles: readonly string[];
  };
  readonly landingPath?: string;
};

export function isPasskeySupported(): boolean {
  return (
    typeof globalThis.PublicKeyCredential === "function" &&
    typeof globalThis.PublicKeyCredential.parseCreationOptionsFromJSON === "function" &&
    typeof globalThis.PublicKeyCredential.parseRequestOptionsFromJSON === "function"
  );
}

// NotAllowedError is how browsers report a dismissed prompt or a timeout; AbortError a caller abort.
export function isUserCancellation(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "NotAllowedError" || error.name === "AbortError")
  );
}

export function passkeyUnsupportedFailure(): PasskeyResult<never> {
  return { kind: "failure", error: { reason: "passkey_unsupported" } };
}

type PostedJson =
  | { readonly kind: "success"; readonly body: unknown }
  | { readonly kind: "failure"; readonly error: LoginFailure };

// Not postJson from auth-email-password: a feature may import another one only through its barrel,
// which pulls React into static pages.
async function postJsonAnonymously(path: string, payload: unknown): Promise<PostedJson> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return { kind: "failure", error: { reason: "network" } };
  }
  const body: unknown = await res.json().catch(() => ({}));
  if (res.status === 429) {
    // The handler limit answers with the wait in the body, the IP limit in the header.
    const retryAfterSeconds =
      parseRetryAfterSeconds(res.headers.get("Retry-After")) ??
      failureFromErrorField(propertyOf(body, "error"), "rate_limited").retryAfterSeconds;
    return {
      kind: "failure",
      error: {
        reason: "rate_limited",
        ...(retryAfterSeconds !== undefined && { retryAfterSeconds }),
      },
    };
  }
  return { kind: "success", body };
}

export async function signInWithPasskeyCore(
  options: SignInWithPasskeyOptions = {},
): Promise<PasskeyResult<PasskeySession>> {
  if (!isPasskeySupported()) return passkeyUnsupportedFailure();

  const start = await fetchLoginOptions();
  if (start.kind === "failure") return start;

  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(start.data.options),
      ...(options.conditional === true && { mediation: "conditional" as const }),
      ...(options.signal !== undefined && { signal: options.signal }),
    });
  } catch (error) {
    // The autofill request starts on its own: a browser or authenticator that cannot serve it
    // (headless Chromium, no authenticator) must not show an error the user never triggered.
    if (options.conditional === true || isUserCancellation(error)) return { kind: "cancelled" };
    return { kind: "failure", error: { reason: "passkey_login_failed" } };
  }
  if (!(credential instanceof PublicKeyCredential)) return { kind: "cancelled" };

  return exchangeForSession(start.data.challengeId, credential.toJSON());
}

async function exchangeForSession(
  challengeId: string,
  response: unknown,
): Promise<PasskeyResult<PasskeySession>> {
  const posted = await postJsonAnonymously(LOGIN_VERIFY_PATH, { challengeId, response });
  if (posted.kind === "failure") return posted;
  const { body } = posted;
  const token = propertyOf(body, "token");
  const user = loginUserOf(propertyOf(body, "user"));
  if (propertyOf(body, "isSuccess") === true && typeof token === "string" && user !== undefined) {
    const landingPath = propertyOf(body, "landingPath");
    return {
      kind: "success",
      data: typeof landingPath === "string" ? { token, user, landingPath } : { token, user },
    };
  }
  return {
    kind: "failure",
    error: failureFromErrorField(propertyOf(body, "error"), "passkey_login_failed"),
  };
}

function loginUserOf(value: unknown): PasskeySession["user"] | undefined {
  const id = propertyOf(value, "id");
  const tenantId = propertyOf(value, "tenantId");
  const roles = propertyOf(value, "roles");
  if (typeof id !== "string" || typeof tenantId !== "string") return undefined;
  if (!Array.isArray(roles) || !roles.every((role) => typeof role === "string")) return undefined;
  return { id, tenantId, roles };
}

type LoginStart = {
  readonly challengeId: string;
  readonly options: PublicKeyCredentialRequestOptionsJSON;
};

// The server's login-options handler builds these; only the field every request needs is checked here.
function isRequestOptionsJson(value: unknown): value is PublicKeyCredentialRequestOptionsJSON {
  return typeof propertyOf(value, "challenge") === "string";
}

async function fetchLoginOptions(): Promise<
  | { readonly kind: "success"; readonly data: LoginStart }
  | { readonly kind: "failure"; readonly error: LoginFailure }
> {
  const posted = await postJsonAnonymously(LOGIN_OPTIONS_PATH, {});
  if (posted.kind === "failure") return posted;
  const { body } = posted;
  const challengeId = propertyOf(body, "challengeId");
  const options = propertyOf(body, "options");
  if (
    propertyOf(body, "isSuccess") === true &&
    typeof challengeId === "string" &&
    isRequestOptionsJson(options)
  ) {
    return { kind: "success", data: { challengeId, options } };
  }
  return {
    kind: "failure",
    error: failureFromErrorField(propertyOf(body, "error"), "passkey_login_failed"),
  };
}
