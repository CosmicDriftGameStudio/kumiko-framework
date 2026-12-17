// Browser side of passkey registration and sign-in on the native WebAuthn JSON API
// (PublicKeyCredential.parse*FromJSON, credential.toJSON()), no extra dependency.

import { failureFromErrorField } from "../../auth-email-password/web/index.ts";
import type { LoginResponse } from "../../auth-foundation/web/index.ts";
import { AuthPasskeyHandlers } from "./constants.ts";
import {
  isPasskeySupported,
  isUserCancellation,
  type PasskeyResult,
  passkeyUnsupportedFailure,
  type SignInWithPasskeyOptions,
  signInWithPasskeyCore,
} from "./passkey-signin-core.ts";

export type { PasskeyResult, SignInWithPasskeyOptions };
export { isPasskeySupported };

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
  if (!isPasskeySupported()) return passkeyUnsupportedFailure();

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

export function signInWithPasskey(
  options: SignInWithPasskeyOptions = {},
): Promise<PasskeyResult<LoginResponse>> {
  return signInWithPasskeyCore(options);
}
