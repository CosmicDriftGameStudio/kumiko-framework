// Shown by the auth gate instead of the app while a mail link names another administration than the
// active one. The app below is not mounted, so nothing is queried or saved before the person chose.

import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type ComponentType, type ReactNode, useState } from "react";
import { type PendingSecondFactor, SecondFactorPendingError } from "./auth-client.ts";
import { AuthCard } from "./auth-form-primitives.tsx";
import type { MfaSetupComponentProps, MfaVerifyComponentProps } from "./auth-gate.tsx";
import { useSession } from "./session.tsx";
import { tenantDisplayName } from "./tenant-label.ts";

export function LinkedTenantScreen({
  linkedTenantId,
  mfaVerifyScreen: MfaVerifyComponent,
  mfaSetupScreen: MfaSetupComponent,
}: {
  readonly linkedTenantId: string;
  readonly mfaVerifyScreen?: ComponentType<MfaVerifyComponentProps> | undefined;
  readonly mfaSetupScreen?: ComponentType<MfaSetupComponentProps> | undefined;
}): ReactNode {
  const t = useTranslation();
  const { Banner, Button } = usePrimitives();
  const { user, tenants, activeTenantId, switchToLinkedTenant, stayInActiveTenant } = useSession();
  const [switching, setSwitching] = useState(false);
  const [failed, setFailed] = useState(false);
  const [secondFactor, setSecondFactor] = useState<PendingSecondFactor | null>(null);
  const target = tenantDisplayName(tenants, linkedTenantId);
  const current = tenantDisplayName(tenants, activeTenantId);

  const handleSwitch = (): void => {
    setSwitching(true);
    setFailed(false);
    switchToLinkedTenant?.().catch((error: unknown) => {
      setSwitching(false);
      const step = error instanceof SecondFactorPendingError ? error.step : null;
      const canAnswer =
        step !== null && (step.kind === "mfa-challenge" ? MfaVerifyComponent : MfaSetupComponent);
      if (canAnswer) setSecondFactor(step);
      else setFailed(true);
    });
  };

  // The factor signs the session over. The reload drops what still belongs to the old tenant, and
  // the gate then takes the parameter off the address.
  const secondFactorProps = {
    onSuccess: () => window.location.reload(),
    onCancel: () => setSecondFactor(null),
  };
  if (secondFactor?.kind === "mfa-challenge" && MfaVerifyComponent) {
    return (
      <MfaVerifyComponent challengeToken={secondFactor.challengeToken} {...secondFactorProps} />
    );
  }
  if (secondFactor?.kind === "mfa-setup-required" && MfaSetupComponent) {
    return (
      <MfaSetupComponent
        preauthSetupToken={secondFactor.preauthSetupToken}
        accountLabel={user?.email ?? ""}
        {...secondFactorProps}
      />
    );
  }

  return (
    <AuthCard
      title={
        target !== undefined
          ? t("auth.linkedTenant.title", { target })
          : t("auth.linkedTenant.titleUnnamed")
      }
      bodyClassName="pb-4"
    >
      <p className="text-sm text-muted-foreground break-words">
        {current !== undefined
          ? t("auth.linkedTenant.body", { current })
          : t("auth.linkedTenant.bodyUnnamed")}
      </p>
      {failed && <Banner variant="error">{t("auth.linkedTenant.switchFailed")}</Banner>}
      <Button variant="primary" onClick={handleSwitch} disabled={switching}>
        {target !== undefined
          ? t("auth.linkedTenant.switch", { target })
          : t("auth.linkedTenant.switchUnnamed")}
      </Button>
      <Button variant="secondary" onClick={() => stayInActiveTenant?.()} disabled={switching}>
        {current !== undefined
          ? t("auth.linkedTenant.stay", { current })
          : t("auth.linkedTenant.stayUnnamed")}
      </Button>
    </AuthCard>
  );
}
