import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import { validateAccessDeclarations } from "../boot-validator/access-declarations.ts";
import { declareEscapeHatch } from "../escape-hatch-declaration.ts";
import { CODEMOD_PLACEHOLDER_REASON_MARKER, reasonProblem } from "../escape-hatch-reason.ts";
import { defineFeature } from "../index.ts";
import { stubWrite, textEntity } from "./boot-fixtures.ts";

const reason = "reads every tenant for the nightly sweep";

describe("reasonProblem", () => {
  test.each([
    "",
    "   ",
    "todo",
    "TODO",
    "Legacy.",
    "n/a",
    "-",
    "todo: fix later",
    "FIXME: revisit",
    "tbd: decide later",
    `lists rows (${CODEMOD_PLACEHOLDER_REASON_MARKER})`,
  ])("%p is rejected", (rejected) => {
    expect(reasonProblem(rejected)).toBeString();
  });

  test.each([
    "cross-tenant job monitoring",
    "SystemAdmin lists tenants platform-wide",
    "legacy import of tenant rows from the old billing system",
  ])("%p is accepted", (accepted) => {
    expect(reasonProblem(accepted)).toBeUndefined();
  });
});

describe("declareEscapeHatch", () => {
  const declare = (given: string) => () =>
    declareEscapeHatch({ reason: given, grants: ["unsafeRaw"] });

  test("accepts a real reason and names the call when it refuses one", () => {
    expect(declare("archives tenant rows on destroy")).not.toThrow();
    expect(declare("todo")).toThrow(/declareEscapeHatch.*placeholder/);
    expect(declare("  ")).toThrow(/declareEscapeHatch.*non-empty/);
  });
});

describe("escapeHatch at registration", () => {
  type JobOptions = Parameters<FeatureRegistrar["job"]>[0];
  type HookOptions = Parameters<FeatureRegistrar["hook"]>[0];
  type ExtensionOptions = Parameters<FeatureRegistrar["applyExtension"]>[0];

  const job = (escapeHatch: JobOptions["escapeHatch"]) =>
    defineFeature("test", (r) => {
      const trigger = { on: "test:event:thing-created" };
      r.job({ name: "sweep", trigger, escapeHatch, handler: async () => {} });
    });
  const hook = (escapeHatch: HookOptions["escapeHatch"]) =>
    defineFeature("test", (r) => {
      const target = { allOf: r.entity(textEntity("thing", [])) };
      r.hook({ type: "postSave", target, escapeHatch, handler: async () => undefined });
    });
  const extension = (escapeHatch: ExtensionOptions["escapeHatch"]) =>
    defineFeature("test", (r) => {
      r.applyExtension({ name: "someExtension", entity: "thing", escapeHatch });
    });

  test.each([
    ["", /non-empty/],
    ["todo", /placeholder/],
  ])("the reason %p is rejected on job, hook and extension", (bad, message) => {
    expect(() => job({ reason: bad, grants: ["systemIdentity"] })).toThrow(message);
    expect(() => hook({ reason: bad, grants: ["systemIdentity"] })).toThrow(message);
    expect(() => extension({ reason: bad })).toThrow(message);
  });

  test("job, hook and write handler must name their grants", () => {
    // @ts-expect-error grants is required
    expect(() => job({ reason })).toThrow(/grants is required/);
    // @ts-expect-error grants is required
    expect(() => hook({ reason })).toThrow(/grants is required/);

    const feature = defineFeature("test", (r) => {
      const sweep = stubWrite("sweep", { access: { roles: ["Admin"] } });
      // @ts-expect-error grants is required
      r.writeHandler({ ...sweep, escapeHatch: { reason } });
    });
    expect(() => validateAccessDeclarations(feature)).toThrow(/grants is required/);
  });

  test("an extension takes only a reason, it always means unsafeRaw", () => {
    expect(extension({ reason }).extensionUsages).toHaveLength(1);
    expect(() => extension({ reason, grants: ["unsafeRaw"] })).toThrow(
      /an extension escapeHatch always means unsafeRaw; remove grants/,
    );
  });
});
