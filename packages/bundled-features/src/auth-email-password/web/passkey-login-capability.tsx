import { createContext, type ReactNode, useContext } from "react";
import type { LoginFailure, LoginResponse } from "./auth-client.ts";

export type PasskeyLoginResult =
  | { readonly kind: "success"; readonly data: LoginResponse }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failure"; readonly error: LoginFailure };

export type PasskeyLoginCapability = {
  readonly isSupported: () => boolean;
  readonly signIn: (options?: {
    /** Autofill mode: the browser offers passkeys in a username field's autofill list. */
    readonly conditional?: boolean;
    readonly signal?: AbortSignal;
  }) => Promise<PasskeyLoginResult>;
};

// auth-passkey supplies this through its client plugin; auth-email-password cannot import
// auth-passkey (both depend on user and tenant, which depend on auth-email-password).
const PasskeyLoginCapabilityContext = createContext<PasskeyLoginCapability | null>(null);

export function PasskeyLoginCapabilityProvider({
  capability,
  children,
}: {
  readonly capability: PasskeyLoginCapability;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <PasskeyLoginCapabilityContext.Provider value={capability}>
      {children}
    </PasskeyLoginCapabilityContext.Provider>
  );
}

export function usePasskeyLoginCapability(): PasskeyLoginCapability | null {
  return useContext(PasskeyLoginCapabilityContext);
}
