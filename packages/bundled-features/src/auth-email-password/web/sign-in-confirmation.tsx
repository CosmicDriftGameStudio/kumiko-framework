// Window over the kept app that asks a signed-in person to prove it is them again before a
// protected write. The app underneath stays mounted, so typed input survives.

import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { SignInMethod } from "@cosmicdrift/kumiko-types/handlers";
import type { ComponentType, ReactNode } from "react";
import { AuthCardInWindowProvider, AuthNotice } from "./auth-form-primitives.tsx";
import type { LoginRouteProps } from "./auth-gate.tsx";

export function SignInConfirmation({
  email,
  method,
  failed,
  onCancel,
  LoginRoute,
}: {
  readonly email: string;
  readonly method: SignInMethod | undefined;
  /** The sign-in went through, but the new session could not be read. */
  readonly failed: boolean;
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
      {failed && <AuthNotice tone="error">{t("auth.confirm.failed")}</AuthNotice>}
      <AuthCardInWindowProvider>
        <LoginRoute confirmFor={{ email, method }} />
      </AuthCardInWindowProvider>
    </Modal>
  );
}
