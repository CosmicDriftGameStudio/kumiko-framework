import { useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { AuthTextAction } from "../../auth-email-password/web/index.ts";

export function MfaCancelAction({
  onCancel,
  label,
  disabled,
}: {
  readonly onCancel: (() => void) | undefined;
  readonly label: string | undefined;
  readonly disabled: boolean;
}): ReactNode {
  const t = useTranslation();
  if (onCancel === undefined) return null;
  return (
    <AuthTextAction onClick={onCancel} disabled={disabled}>
      {label ?? t("auth.mfa.verify.backToLogin")}
    </AuthTextAction>
  );
}
