import { describe, expect, test } from "bun:test";
import { buildTarget } from "../build-target.ts";
import { createRegistry, defineFeature } from "../index.ts";

const defineTextContent = () =>
  defineFeature("text-content", (r) => {
    const handle = r.treeActions({
      edit: { args: { slug: "" as string } },
      list: {},
    });
    return { handle };
  });

const textContentActions = { edit: { args: { slug: "" } }, list: {} };

describe("r.treeActions — registrar slot", () => {
  test("feature without r.treeActions leaves the slot undefined", () => {
    const feature = defineFeature("empty", () => {});
    expect(feature.treeActions).toBeUndefined();
  });

  test("single r.treeActions call stores the map on the FeatureDefinition", () => {
    expect(defineTextContent().treeActions).toEqual(textContentActions);
  });

  test("returns a typed handle carrying id + literal-typed treeActions", () => {
    const { handle } = defineTextContent().exports;
    expect(handle.id).toBe("text-content");
    expect(handle.treeActions).toEqual(textContentActions);
  });

  test("second r.treeActions call throws — only-once-guard", () => {
    expect(() =>
      defineFeature("dupe", (r) => {
        r.treeActions({ edit: { args: { slug: "" as string } } });
        r.treeActions({ list: {} });
      }),
    ).toThrow(/r\.treeActions\(\) already called/);
  });

  test("returned handle is frozen — cannot mutate id or actions after creation", () => {
    expect(Object.isFrozen(defineTextContent().exports.handle)).toBe(true);
  });
});

describe("Registry.getTreeActions", () => {
  test("empty registry returns undefined actions", () => {
    expect(createRegistry([]).getTreeActions("nonexistent")).toBeUndefined();
  });

  test("getTreeActions returns the erased map for a feature that declared r.treeActions", () => {
    const reg = createRegistry([defineTextContent()]);
    expect(reg.getTreeActions("text-content")).toEqual(textContentActions);
  });

  test("getTreeActions returns undefined for a feature without r.treeActions", () => {
    const reg = createRegistry([defineFeature("no-actions", () => {})]);
    expect(reg.getTreeActions("no-actions")).toBeUndefined();
  });
});

// The typed handle from r.treeActions must survive the module boundary (setup export on
// FeatureDefinition) into buildTarget; otherwise type drift between the layers shows up late.
describe("Schicht-1↔Schicht-2 Bridge — buildTarget against real defineFeature handle", () => {
  test("buildTarget compiles + runs against handle from feature.exports", () => {
    // The proof: this call typechecks WITHOUT casts or unknowns.
    const ref = buildTarget({
      target: defineTextContent().exports.handle,
      action: "edit",
      args: { slug: "imprint" },
    });
    expect(ref).toMatchObject({ featureId: "text-content", action: "edit" });
    expect(ref.args).toEqual({ slug: "imprint" });
  });

  test("NoArgs action through the bridge — list without args", () => {
    const ref = buildTarget({ target: defineTextContent().exports.handle, action: "list" });
    expect(ref).toEqual({ featureId: "text-content", action: "list" });
  });

  test("Compile-Time-Pinning — typed handle rejects falsche Calls (@ts-expect-error)", () => {
    const textContent = defineTextContent();

    // @ts-expect-error — "delet" is not an action in the handle
    buildTarget({ target: textContent.exports.handle, action: "delet", args: { slug: "x" } });

    // @ts-expect-error — slug must be a string, not a number
    buildTarget({ target: textContent.exports.handle, action: "edit", args: { slug: 42 } });

    // @ts-expect-error — list has no args; the args field is not allowed
    buildTarget({ target: textContent.exports.handle, action: "list", args: { x: 1 } });

    // @ts-expect-error — edit requires args, which are missing
    buildTarget({ target: textContent.exports.handle, action: "edit" });

    // The corresponding happy path through the same handle builds the correct TargetRef.
    const validRef = buildTarget({
      target: textContent.exports.handle,
      action: "edit",
      args: { slug: "imprint" },
    });
    expect(validRef).toMatchObject({ featureId: "text-content", action: "edit" });
    expect(validRef.args).toEqual({ slug: "imprint" });
  });
});
