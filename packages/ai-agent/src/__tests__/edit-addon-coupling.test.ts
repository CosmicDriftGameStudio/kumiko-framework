// Calls the exported check directly rather than booting an app — same shape as
// auth-foundation/__tests__/token-verifier.test.ts.

import { describe, expect, test } from "bun:test";
import { createAiAgentEditFeature } from "../edit/index.ts";
import { validateEditAddonCoupling } from "../feature.ts";

describe("validateEditAddonCoupling", () => {
  test("editEnabled: true + add-on mounted → does not throw", () => {
    expect(() => validateEditAddonCoupling([createAiAgentEditFeature()], true)).not.toThrow();
  });

  test("editEnabled omitted (false) + add-on not mounted → does not throw", () => {
    expect(() => validateEditAddonCoupling([], false)).not.toThrow();
  });

  test("editEnabled: true + add-on missing → throws, names ai-agent-edit", () => {
    expect(() => validateEditAddonCoupling([], true)).toThrow(/ai-agent-edit/);
  });

  test("editEnabled omitted (false) + add-on mounted → throws, names editEnabled", () => {
    expect(() => validateEditAddonCoupling([createAiAgentEditFeature()], false)).toThrow(
      /editEnabled/,
    );
  });
});
