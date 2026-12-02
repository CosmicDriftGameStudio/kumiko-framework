// Browser side of passkey registration and sign-in on the native WebAuthn JSON API
// (PublicKeyCredential.parse*FromJSON, credential.toJSON()), no extra dependency.

import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  failureFromErrorField,
  type LoginFailure,
  type LoginResponse,
  toLoginResponse,
} from "../../auth-email-password/web/index.ts";
import { AuthPasskeyHandlers } from "./constants.ts";

const LOGIN_OPTIONS_PATH = "/api/auth/passkey/login-options";
const LOGIN_VERIFY_PATH = "/api/auth/passkey/login-verify";

// Structurally satisfied by the renderer's dispatcher (createLiveDispatcher().write).
export type PasskeyWriteClient = {
  write<TData = unknown>(
    type: string,
    payload: unknown,
  ): Promise<
    | { readonly isSuccess: true; readonly data: TData }
    | { readonly isSuccess: false; readonly error: unknown }
  >;
};

export type PasskeyResult<TData> =
  | { readonly kind: "success"; readonly data: TData }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failure"; readonly error: LoginFailure };

export type SignInWithPasskeyOptions = {
  /** Autofill mode: the browser offers passkeys in a username field's autofill list. */
  readonly conditional?: boolean;
  readonly signal?: AbortSignal;
};

export function isPasskeySupported(): boolean {
  return (
    typeof globalThis.PublicKeyCredential === "function" &&
    typeof globalThis.PublicKeyCredential.parseCreationOptionsFromJSON === "function" &&
    typeof globalThis.PublicKeyCredential.parseRequestOptionsFromJSON === "function"
  );
}

// NotAllowedError is how browsers report a dismissed prompt or a timeout; AbortError a caller abort.
function isUserCancellation(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "NotAllowedError" || error.name === "AbortError")
  );
}

function unsupportedFailure(): PasskeyResult<never> {
  return { kind: "failure", error: { reason: "passkey_unsupported" } };
}

export type PasskeyReauth = {
  readonly currentPassword?: string;
  readonly mfaCode?: string;
  readonly emailRequestId?: string;
  readonly emailCode?: string;
};

export async function registerPasskey(
  client: PasskeyWriteClient,
  name: string,
  reauth: PasskeyReauth,
): Promise<PasskeyResult<{ readonly registered: true }>> {
  if (!isPasskeySupported()) return unsupportedFailure();

  const start = await client.write<{ options: PublicKeyCredentialCreationOptionsJSON }>(
    AuthPasskeyHandlers.registerOptions,
    {},
  );
  if (!start.isSuccess) {
    return {
      kind: "failure",
      error: failureFromErrorField(start.error, "passkey_register_failed"),
    };
  }

  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(start.data.options),
    });
  } catch (error) {
    if (isUserCancellation(error)) return { kind: "cancelled" };
    return { kind: "failure", error: { reason: "passkey_register_failed" } };
  }
  if (!(credential instanceof PublicKeyCredential)) return { kind: "cancelled" };

  const done = await client.write<{ registered: true }>(AuthPasskeyHandlers.registerVerify, {
    response: credential.toJSON(),
    name,
    ...(reauth.currentPassword !== undefined &&
      reauth.currentPassword !== "" && { currentPassword: reauth.currentPassword }),
    ...(reauth.mfaCode !== undefined && reauth.mfaCode !== "" && { mfaCode: reauth.mfaCode }),
    ...(reauth.emailRequestId !== undefined &&
      reauth.emailCode !== undefined &&
      reauth.emailCode !== "" && {
        emailRequestId: reauth.emailRequestId,
        emailCode: reauth.emailCode,
      }),
  });
  if (!done.isSuccess) {
    return { kind: "failure", error: failureFromErrorField(done.error, "passkey_register_failed") };
  }
  return { kind: "success", data: done.data };
}

export async function signInWithPasskey(
  options: SignInWithPasskeyOptions = {},
): Promise<PasskeyResult<LoginResponse>> {
  if (!isPasskeySupported()) return unsupportedFailure();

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
): Promise<PasskeyResult<LoginResponse>> {
  const res = await fetch(LOGIN_VERIFY_PATH, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      challengeId,
      response,
    }),
  });
  if (res.status === 429) return { kind: "failure", error: { reason: "rate_limited" } };
  const body: unknown = await res.json().catch(() => ({}));
  const token = propertyOf(body, "token");
  const user = loginUserOf(propertyOf(body, "user"));
  if (propertyOf(body, "isSuccess") === true && typeof token === "string" && user !== undefined) {
    return { kind: "success", data: toLoginResponse(token, user, propertyOf(body, "landingPath")) };
  }
  return {
    kind: "failure",
    error: failureFromErrorField(propertyOf(body, "error"), "passkey_login_failed"),
  };
}

function loginUserOf(value: unknown): LoginResponse["user"] | undefined {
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
  const res = await fetch(LOGIN_OPTIONS_PATH, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  if (res.status === 429) return { kind: "failure", error: { reason: "rate_limited" } };
  const body: unknown = await res.json().catch(() => ({}));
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
