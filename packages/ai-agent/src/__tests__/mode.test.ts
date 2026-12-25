import { describe, expect, test } from "bun:test";
import { clampAgentMode, isAgentMode } from "../mode.ts";
import { AGENT_MODES, type AgentMode } from "../types.ts";

describe("isAgentMode", () => {
  test("accepts every declared mode", () => {
    for (const mode of AGENT_MODES) {
      expect(isAgentMode(mode)).toBe(true);
    }
  });

  test("rejects wrong casing, unknown strings and non-strings", () => {
    for (const value of ["EDIT", "admin", "", null, undefined, 42, {}, ["edit"]]) {
      expect(isAgentMode(value)).toBe(false);
    }
  });
});

describe("clampAgentMode", () => {
  const MODES: readonly AgentMode[] = AGENT_MODES;

  test("requested undefined always returns configured, for every configured mode", () => {
    for (const configured of MODES) {
      expect(clampAgentMode(configured)).toBe(configured);
      expect(clampAgentMode(configured, undefined)).toBe(configured);
    }
  });

  test("full 3x4 matrix: configured x requested (undefined + 3 valid modes)", () => {
    const expected: Record<AgentMode, Record<"undefined" | AgentMode, AgentMode>> = {
      "read-only": {
        undefined: "read-only",
        "read-only": "read-only",
        approval: "read-only",
        edit: "read-only",
      },
      approval: {
        undefined: "approval",
        "read-only": "read-only",
        approval: "approval",
        edit: "approval",
      },
      edit: {
        undefined: "edit",
        "read-only": "read-only",
        approval: "approval",
        edit: "edit",
      },
    };

    for (const configured of MODES) {
      expect(clampAgentMode(configured, undefined)).toBe(expected[configured].undefined);
      for (const requested of MODES) {
        expect(clampAgentMode(configured, requested)).toBe(expected[configured][requested]);
      }
    }
  });

  test("invalid requested values fall back to configured, for every configured mode", () => {
    const invalidValues: readonly unknown[] = ["EDIT", "admin", "", null, 42, {}];
    for (const configured of MODES) {
      for (const requested of invalidValues) {
        expect(clampAgentMode(configured, requested)).toBe(configured);
      }
    }
  });

  test("security core: a client can never widen its own permissions", () => {
    expect(clampAgentMode("approval", "edit")).toBe("approval");
    expect(clampAgentMode("read-only", "edit")).toBe("read-only");
    expect(clampAgentMode("read-only", "approval")).toBe("read-only");
  });

  test("a client can narrow its own permissions", () => {
    expect(clampAgentMode("edit", "read-only")).toBe("read-only");
    expect(clampAgentMode("edit", "approval")).toBe("approval");
    expect(clampAgentMode("approval", "read-only")).toBe("read-only");
  });
});
