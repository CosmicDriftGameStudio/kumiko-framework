import { describe, expect, test } from "bun:test";
import {
  createEntity,
  createTextField,
  defineFeature,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { createAuditFeature } from "../../audit/index.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/feature.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { createDataRetentionFeature } from "../../data-retention/index.ts";
import { createFoldersFeature } from "../../folders/index.ts";
import { createLedgerFeature } from "../../ledger/feature.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { createUserFeature } from "../../user/index.ts";
import { TENANT_LIFECYCLE_BOOT_RULES } from "../boot-rules.ts";
import { createTenantLifecycleFeature } from "../feature.ts";

const appAccountEntity = createEntity({
  name: "account",
  table: "read_app_accounts",
  fields: {
    holder: createTextField({
      personal: "tenant",
      find: "none",
      default: "",
      anonymize: () => "[ANONYMIZED]",
    }),
  },
});

function appFeatureWithAccountEntity() {
  return defineFeature("app-accounts", (r) => {
    r.entity(appAccountEntity);
  });
}

function tenantLifecycleFeatures() {
  return [
    createConfigFeature(),
    createTenantFeature(),
    createComplianceProfilesFeature(),
    createTenantLifecycleFeature(),
  ];
}

describe("tenant-lifecycle destroy-hook coverage for delegated ledger and folders hooks", () => {
  test("boots with the real owner features of every delegated hook", () => {
    expect(() =>
      validateBoot([
        ...tenantLifecycleFeatures(),
        createUserFeature(),
        createAuditFeature(),
        createDataRetentionFeature(),
        createLedgerFeature(),
        createFoldersFeature({ parents: ["account"] }),
      ]),
    ).not.toThrow();
  });

  test("an app entity named like a ledger entity is not covered when ledger is not mounted", () => {
    expect(() =>
      validateBoot([...tenantLifecycleFeatures(), appFeatureWithAccountEntity()]),
    ).toThrow(TENANT_LIFECYCLE_BOOT_RULES.tenantSubjectWithoutDestroyHook.id);
  });

  test("an app entity named like a ledger entity is not covered by the ledger hook either", () => {
    expect(() =>
      validateBoot([
        ...tenantLifecycleFeatures(),
        createLedgerFeature(),
        appFeatureWithAccountEntity(),
      ]),
    ).toThrow(TENANT_LIFECYCLE_BOOT_RULES.tenantSubjectWithoutDestroyHook.id);
  });

  test("an app entity named access-log is not covered when audit is not mounted", () => {
    const appAccessLogEntity = createEntity({
      name: "access-log",
      table: "read_app_access_log",
      fields: appAccountEntity.fields,
    });
    const appFeature = defineFeature("app-access-log", (r) => {
      r.entity(appAccessLogEntity);
    });
    expect(() => validateBoot([...tenantLifecycleFeatures(), appFeature])).toThrow(
      TENANT_LIFECYCLE_BOOT_RULES.tenantSubjectWithoutDestroyHook.id,
    );
  });
});
