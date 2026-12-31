// #region features
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createInboundMailFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";
import { createInboundProviderImapFeature } from "@cosmicdrift/kumiko-bundled-features/inbound-provider-imap";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";

export const features = [
  createComplianceProfilesFeature(),
  createTenantLifecycleFeature(),
  createSecretsFeature(),
  createInboundMailFoundationFeature(),
  createInboundProviderImapFeature(),
];

// #endregion features

// #region supervisor
import { createInboundMailSupervisor } from "@cosmicdrift/kumiko-bundled-features/inbound-mail-foundation";
import { SYSTEM_USER_ID, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createDistributedLock } from "@cosmicdrift/kumiko-framework/pipeline";
import { runWorkerApp } from "@cosmicdrift/kumiko-server-runtime";

await runWorkerApp({
  features,
  includeBundled: true, // config, user and tenant, the same as your API process
  wireComponents: async ({ db, redis, registry, secrets, dispatchSystemWrite, lifecycle }) => {
    // #region start-supervisor
    const supervisor = createInboundMailSupervisor({
      providerCtx: { registry, auditUserId: SYSTEM_USER_ID, ...(secrets && { secrets }) },
      db,
      dispatchWrite: (args) =>
        dispatchSystemWrite({ ...args, tenantId: args.tenantId as TenantId }),
      lock: createDistributedLock(redis, "inbound-mail:watch:"),
    });
    lifecycle.registerShutdownHook("inbound-mail-supervisor", () => supervisor.stop());
    await supervisor.start();
    // #endregion start-supervisor
  },
});
// #endregion supervisor
