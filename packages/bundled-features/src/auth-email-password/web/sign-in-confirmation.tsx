// Window over the kept app that asks a signed-in person to prove it is them again before a
// protected write. The app underneath stays mounted, so typed input survives.

import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { SignInMethod } from "@cosmicdrift/kumiko-types/handlers";
import type { ComponentType, ReactNode } from "react";
import { AuthCardInWindowProvider } from "./auth-form-primitives.tsx";
import type { LoginRouteProps } from "./auth-gate.tsx";

export function SignInConfirmation({
  email,
  method,
  onCancel,
  LoginRoute,
}: {
  readonly email: string;
  readonly method: SignInMethod | undefined;
  readonly onCancel: () => void;
  readonly LoginRoute: ComponentType<LoginRouteProps>;
}): ReactNode {
  const t = useTranslation();
  const { Modal } = usePrimitives();
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={t("auth.confirm.title")}
      testId="sign-in-confirmation"
    >
      <AuthCardInWindowProvider>
        <LoginRoute confirmFor={{ email, method }} />
      </AuthCardInWindowProvider>
    </Modal>
  );
}
