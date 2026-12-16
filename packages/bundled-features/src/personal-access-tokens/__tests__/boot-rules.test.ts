import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createMcpServerFeature } from "../../mcp-server/index.ts";
import { bootRuleViolationOf } from "../../shared/__tests__/boot-rule-violation-of.ts";
import { validateMcpKindMatchesServer } from "../kinds-check.ts";
import { validateScopeEventContracts } from "../scope-events-check.ts";

describe("personal-access-tokens boot rules", () => {
  test("a scope event without a public contract violates scope-event-without-contract", () => {
    const app = defineFeature("pat-rule-app", () => {});
    const error = bootRuleViolationOf(() =>
      validateScopeEventContracts(
        { support: { label: "Support", read: [], events: ["ghost.created"] } },
        [app],
      ),
    );
    expect(error.rule.id).toBe("personal-access-tokens/scope-event-without-contract");
    expect(error.message).toContain('lists event "ghost.created" without a public contract');
  });

  test("offering MCP tokens without an MCP server violates mcp-kind-without-server", () => {
    const error = bootRuleViolationOf(() => validateMcpKindMatchesServer(["api", "mcp"], []));
    expect(error.rule.id).toBe("personal-access-tokens/mcp-kind-without-server");
  });

  test("an MCP server without MCP tokens violates mcp-server-without-kind", () => {
    const error = bootRuleViolationOf(() =>
      validateMcpKindMatchesServer(["api"], [createMcpServerFeature()]),
    );
    expect(error.rule.id).toBe("personal-access-tokens/mcp-server-without-kind");
  });

  test("both together or neither boots", () => {
    expect(() => validateMcpKindMatchesServer(["api"], [])).not.toThrow();
    expect(() => validateMcpKindMatchesServer(["mcp"], [createMcpServerFeature()])).not.toThrow();
  });
});
