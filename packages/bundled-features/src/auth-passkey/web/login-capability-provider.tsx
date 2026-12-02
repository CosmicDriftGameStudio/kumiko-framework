import type { ReactNode } from "react";
import { PasskeyLoginCapabilityProvider } from "../../auth-email-password/web/index.ts";
import { isPasskeySupported, signInWithPasskey } from "./passkey-client.ts";

const passkeyLoginCapability = { isSupported: isPasskeySupported, signIn: signInWithPasskey };

export function PasskeyLoginProvider({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <PasskeyLoginCapabilityProvider capability={passkeyLoginCapability}>
      {children}
    </PasskeyLoginCapabilityProvider>
  );
}
