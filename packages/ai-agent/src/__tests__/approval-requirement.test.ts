import { describe, expect, test } from "bun:test";
import type { ToolDispatchDescriptor } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { AgentEffect, AgentRisk } from "@cosmicdrift/kumiko-framework/engine";
import { requiresApproval } from "../approval-requirement.ts";

function serverWrite(risk: AgentRisk, effect?: AgentEffect): ToolDispatchDescriptor {
  return {
    kind: "server",
    op: "write",
    qn: "plan:write:adjust",
    risk,
    ...(effect !== undefined && { effect }),
  };
}

function serverQuery(risk: AgentRisk): ToolDispatchDescriptor {
  return { kind: "server", op: "query", qn: "plan:query:detail", risk };
}

describe("requiresApproval", () => {
  test("a low-risk write with effect proposal runs without approval", () => {
    expect(requiresApproval(serverWrite("low", "proposal"))).toBe(false);
  });

  test("a mid-risk proposal write still needs approval", () => {
    expect(requiresApproval(serverWrite("mid", "proposal"))).toBe(true);
  });

  test("a high-risk proposal write still needs approval", () => {
    expect(requiresApproval(serverWrite("high", "proposal"))).toBe(true);
  });

  test("a write without an effect needs approval at every risk", () => {
    expect(requiresApproval(serverWrite("low"))).toBe(true);
    expect(requiresApproval(serverWrite("mid"))).toBe(true);
    expect(requiresApproval(serverWrite("high"))).toBe(true);
  });

  test("queries need approval above low risk only", () => {
    expect(requiresApproval(serverQuery("low"))).toBe(false);
    expect(requiresApproval(serverQuery("mid"))).toBe(true);
    expect(requiresApproval(serverQuery("high"))).toBe(true);
  });

  test("client tools and unknown descriptors need no approval", () => {
    expect(requiresApproval({ kind: "client", op: "ask_user" })).toBe(false);
    expect(requiresApproval(undefined)).toBe(false);
  });
});
