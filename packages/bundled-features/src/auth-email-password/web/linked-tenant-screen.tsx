// Shown by the auth gate instead of the app while a mail link names another administration than the
// active one. The app below is not mounted, so nothing is queried or saved before the person chose.

import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useState } from "react";
import type { TenantSummary } from "./auth-client.ts";
import { AuthCard } from "./auth-form-primitives.tsx";
import { useSession } from "./session.tsx";

export type LinkedTenantScreenProps = {
  readonly tenants: readonly TenantSummary[];
  readonly activeTenantId: string | null;
  readonly linkedTenantId: string;
  readonly onSwitch: () => Promise<void>;
  readonly onStay: () => void;
};

// Never the id: a person cannot tell which administration an identifier belongs to.
function nameOf(tenants: readonly TenantSummary[], tenantId: string | null): string | undefined {
  const name = tenants.find((tenant) => tenant.tenantId === tenantId)?.name?.trim();
  return name === undefined || name === "" ? undefined : name;
}

export function LinkedTenantScreen({
  tenants,
  activeTenantId,
  linkedTenantId,
  onSwitch,
  onStay,
}: LinkedTenantScreenProps): ReactNode {
  const t = useTranslation();
  const { Banner, Button } = usePrimitives();
  const [switching, setSwitching] = useState(false);
  const [failed, setFailed] = useState(false);
  const target = nameOf(tenants, linkedTenantId);
  const current = nameOf(tenants, activeTenantId);

  const handleSwitch = (): void => {
    setSwitching(true);
    setFailed(false);
    onSwitch().catch(() => {
      setFailed(true);
      setSwitching(false);
    });
  };

  return (
    <div>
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
        <Button variant="secondary" onClick={onStay} disabled={switching}>
          {current !== undefined
            ? t("auth.linkedTenant.stay", { current })
            : t("auth.linkedTenant.stayUnnamed")}
        </Button>
      </AuthCard>
    </div>
  );
}

export function LinkedTenantPrompt({
  linkedTenantId,
}: {
  readonly linkedTenantId: string;
}): ReactNode {
  const { tenants, activeTenantId, switchToLinkedTenant, stayInActiveTenant } = useSession();
  if (switchToLinkedTenant === undefined || stayInActiveTenant === undefined) return null;
  return (
    <LinkedTenantScreen
      tenants={tenants}
      activeTenantId={activeTenantId}
      linkedTenantId={linkedTenantId}
      onSwitch={switchToLinkedTenant}
      onStay={stayInActiveTenant}
    />
  );
}
