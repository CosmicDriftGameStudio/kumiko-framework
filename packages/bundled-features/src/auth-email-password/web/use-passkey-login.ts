import { useOnKeyChange } from "@cosmicdrift/kumiko-renderer";
import { useCallback, useRef } from "react";
import type { LoginFailure, LoginResponse } from "./auth-client.ts";
import type { PasskeyLoginCapability, PasskeyLoginResult } from "./passkey-login-capability.tsx";

export type PasskeyLoginOptions = {
  readonly capability: PasskeyLoginCapability | null;
  /** The server offers passkey sign-in (login-options) and the browser supports it. */
  readonly enabled: boolean;
  readonly onSuccess: (data: LoginResponse) => void;
  readonly onFailure: (error: LoginFailure) => void;
};

function browserOffersAutofill(): boolean {
  return typeof globalThis.PublicKeyCredential?.isConditionalMediationAvailable === "function";
}

export function passkeySignInAvailable(
  capability: PasskeyLoginCapability | null,
  serverOffersPasskey: boolean,
): boolean {
  return serverOffersPasskey && capability?.isSupported() === true;
}

// A dismissed prompt or a caller abort is "cancelled": the user chose something else, not an error.
export function usePasskeyLogin({
  capability,
  enabled,
  onSuccess,
  onFailure,
}: PasskeyLoginOptions): {
  readonly signInWithButton: () => Promise<void>;
  readonly abortAutofill: () => void;
} {
  const handlers = useRef({ onSuccess, onFailure });
  handlers.current = { onSuccess, onFailure };
  const autofill = useRef<AbortController | null>(null);

  const settle = useCallback((result: PasskeyLoginResult): void => {
    if (result.kind === "success") handlers.current.onSuccess(result.data);
    else if (result.kind === "failure") handlers.current.onFailure(result.error);
  }, []);

  const abortAutofill = useCallback((): void => {
    autofill.current?.abort();
    autofill.current = null;
  }, []);

  useOnKeyChange(enabled && browserOffersAutofill() ? "autofill" : null, () => {
    const controller = new AbortController();
    autofill.current = controller;
    void (async () => {
      if (capability === null) return;
      if (!(await PublicKeyCredential.isConditionalMediationAvailable())) return;
      const result = await capability.signIn({ conditional: true, signal: controller.signal });
      if (!controller.signal.aborted) settle(result);
    })();
  });

  const signInWithButton = useCallback(async (): Promise<void> => {
    abortAutofill();
    if (capability !== null) settle(await capability.signIn());
  }, [abortAutofill, capability, settle]);

  return { signInWithButton, abortAutofill };
}
