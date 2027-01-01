import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
  createEntity,
  createTextField,
  defineFeature,
  EXT_TENANT_DATA,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { tenantLifecycleFeatures } from "../../__tests__/feature-bundles.ts";

let warnSpy: ReturnType<typeof spyOn>;
beforeEach(() => {
  warnSpy = spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warnSpy.mockRestore();
});

const text = () => createTextField({ personal: false, reason: "technical_reference" });
const fields = { title: text() };
const destroy = async () => {};

const app = defineFeature("survivor-probe", (r) => {
  r.requires({ features: ["tenant-lifecycle"] });
  for (const name of ["survivor", "second-survivor", "hooked"]) {
    r.entity(createEntity({ name, fields }));
  }
  r.entity(
    createEntity({ name: "about-tenant", tenantRef: "subjectId", fields: { subjectId: text() } }),
  );
  r.applyExtension({ name: EXT_TENANT_DATA, entity: "hooked", destroy });
});

// A global entity is only bootable in a system-scoped feature.
const catalogApp = defineFeature("survivor-catalog", (r) => {
  r.systemScope();
  r.entity(createEntity({ name: "catalog", tenancy: "global", systemStream: true, fields }));
});

// Shares its name with an entity whose destroy hook a bundled feature delegates to another one.
const namesakeApp = defineFeature("survivor-namesake", (r) => {
  r.requires({ features: ["tenant-lifecycle"] });
  r.entity(createEntity({ name: "account", fields }));
  r.applyExtension({ name: EXT_TENANT_DATA, entity: "account", destroy });
});

test("one boot warning names every entity that outlives its tenant, and no covered one", () => {
  validateBoot([...tenantLifecycleFeatures(), app, catalogApp, namesakeApp]);

  const warnings = warnSpy.mock.calls
    .map(([message]: unknown[]) => String(message))
    .filter((message: string) => message.includes("leave the rows of these entities behind"));
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain('"survivor" (feature "survivor-probe")');
  expect(warnings[0]).toContain('"second-survivor" (feature "survivor-probe")');
  const covered = ["hooked", "catalog", "about-tenant", "account"];
  for (const name of [...covered, "tenant-membership", "tenant-compliance-profile"]) {
    expect(warnings[0]).not.toContain(`"${name}"`);
  }
});
