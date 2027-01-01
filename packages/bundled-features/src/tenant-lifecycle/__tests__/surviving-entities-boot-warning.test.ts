import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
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

const title = () => createTextField({ personal: false, reason: "technical_reference" });
const noop = async () => {};

const app = defineFeature("survivor-probe", (r) => {
  r.requires({ features: ["tenant-lifecycle"] });
  r.entity(createEntity({ name: "survivor", fields: { title: title() } }));
  r.entity(createEntity({ name: "second-survivor", fields: { title: title() } }));
  r.entity(createEntity({ name: "hooked", fields: { title: title() } }));
  r.entity(
    createEntity({ name: "about-tenant", tenantRef: "subjectId", fields: { subjectId: title() } }),
  );
  r.applyExtension({ name: EXT_TENANT_DATA, entity: "hooked", destroy: noop });
});

// A global entity is only bootable in a system-scoped feature.
const catalogApp = defineFeature("survivor-catalog", (r) => {
  r.systemScope();
  r.entity(
    createEntity({
      name: "catalog",
      tenancy: "global",
      systemStream: true,
      fields: { title: title() },
    }),
  );
});

function survivorWarnings(): string[] {
  return warnSpy.mock.calls
    .map((args: unknown[]) => String(args[0]))
    .filter((message: string) => message.includes("leave the rows of these entities behind"));
}

// Shares its name with an entity whose destroy hook a bundled feature delegates to another one.
const namesakeApp = defineFeature("survivor-namesake", (r) => {
  r.requires({ features: ["tenant-lifecycle"] });
  r.entity(createEntity({ name: "account", fields: { title: title() } }));
  r.applyExtension({ name: EXT_TENANT_DATA, entity: "account", destroy: noop });
});

describe("tenant-lifecycle boot warning for entities without a destroy hook", () => {
  test("does not name an app entity with its own hook that shares a delegated name", () => {
    validateBoot([...tenantLifecycleFeatures(), namesakeApp]);

    expect(survivorWarnings().join("\n")).not.toContain('"account"');
  });

  test("names every entity that outlives its tenant in one warning", () => {
    validateBoot([...tenantLifecycleFeatures(), app, catalogApp]);

    expect(survivorWarnings()).toHaveLength(1);
    const [warning] = survivorWarnings();
    expect(warning).toContain('"survivor" (feature "survivor-probe")');
    expect(warning).toContain('"second-survivor" (feature "survivor-probe")');
    for (const covered of [
      "hooked",
      "catalog",
      "about-tenant",
      "tenant-membership",
      "tenant-compliance-profile",
    ]) {
      expect(warning).not.toContain(`"${covered}"`);
    }
  });
});
