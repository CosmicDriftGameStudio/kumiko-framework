// `content`/`note` used to carry `userOwned: { ownerField: "authorId" }`, and
// user-data-rights' V3 boot-check (`validateGdprPiiHookCoverage`) rejected
// mounting a userOwned entity without a matching EXT_USER_DATA hook. The
// annotation was wrong (see entity.ts) and is gone, so `content`/`note` no
// longer encrypt.
//
// `authorId` itself is `personal: "ref"` — a plain FK
// into `user` with no annotated content of its own, so it triggers no
// encryption but still carries Art.17 obligations. That re-activates the V3
// guard on this entity: mounting `prompt-store` + `user-data-rights` without
// `prompt-store-user-data` now throws, same as it did for the old (wrong)
// `content` annotation.

import { describe, expect, spyOn, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createTenantLifecycleFeature } from "@cosmicdrift/kumiko-bundled-features/tenant-lifecycle";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { promptTemplateVersionEntity } from "../entity.ts";
import {
  promptStoreFeature,
  promptStoreTenantDataFeature,
  promptStoreUserDataFeature,
} from "../index.ts";

function baseFeatures() {
  return [
    createConfigFeature(),
    createTenantFeature(),
    createUserFeature(),
    createAuthFoundationFeature(),
    createPersonalAccessTokensFeature({ scopes: {} }),
    createSessionsFeature(),
    createDataRetentionFeature(),
    createComplianceProfilesFeature(),
    createFilesFeature(),
    createUserDataRightsFeature(),
    createUserDataRightsDefaultsFeature(),
    aiFoundationFeature,
  ];
}

function piiAnnotationsOf(field: object) {
  return {
    userOwned: "userOwned" in field ? field.userOwned : undefined,
    tenantOwned: "tenantOwned" in field ? field.tenantOwned : undefined,
    pii: "pii" in field ? field.pii : undefined,
  };
}

describe("prompt-store GDPR boot coverage", () => {
  test("no field is encryption-annotated — the resolver reads the column raw", () => {
    for (const [fieldName, field] of Object.entries(promptTemplateVersionEntity.fields)) {
      expect({ fieldName, ...piiAnnotationsOf(field) }).toEqual({
        fieldName,
        userOwned: undefined,
        tenantOwned: undefined,
        pii: undefined,
      });
    }
  });

  test("authorId is subjectRef — carries Art.17 obligations without encrypting", () => {
    const authorId = promptTemplateVersionEntity.fields.authorId as { subjectRef?: true };
    expect(authorId.subjectRef).toBe(true);
  });

  test("prompt-store + prompt-store-user-data + user-data-rights → boot succeeds", () => {
    expect(() =>
      validateBoot([...baseFeatures(), promptStoreFeature, promptStoreUserDataFeature]),
    ).not.toThrow();
  });

  test("prompt-store + user-data-rights WITHOUT prompt-store-user-data → V3 guard throws", () => {
    expect(() => validateBoot([...baseFeatures(), promptStoreFeature])).toThrow(
      /has user-subject fields \(authorId\)/,
    );
  });

  test("boot no longer warns that authorId has no personal annotation", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    try {
      validateBoot([...baseFeatures(), promptStoreFeature, promptStoreUserDataFeature]);
      const staleWarning = warnSpy.mock.calls.find(
        (args: unknown[]) =>
          String(args[0]).includes("authorId") &&
          String(args[0]).includes("no personal annotation"),
      );
      expect(staleWarning).toBeUndefined();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("prompt-store tenant-destroy coverage warning", () => {
  function warningsFor(features: Parameters<typeof validateBoot>[0]): string[] {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const check of promptStoreFeature.bootChecks) check({ features });
      return warnSpy.mock.calls
        .map((args: unknown[]) => args.join(" "))
        .filter((line) => line.includes("prompt-store-tenant-data"));
    } finally {
      warnSpy.mockRestore();
    }
  }

  test("warns when tenant-lifecycle is mounted without prompt-store-tenant-data", () => {
    expect(warningsFor([promptStoreFeature, createTenantLifecycleFeature()])).toHaveLength(1);
  });

  test("is silent with prompt-store-tenant-data mounted or without tenant-lifecycle", () => {
    expect(
      warningsFor([
        promptStoreFeature,
        createTenantLifecycleFeature(),
        promptStoreTenantDataFeature,
      ]),
    ).toHaveLength(0);
    expect(warningsFor([promptStoreFeature])).toHaveLength(0);
  });
});
