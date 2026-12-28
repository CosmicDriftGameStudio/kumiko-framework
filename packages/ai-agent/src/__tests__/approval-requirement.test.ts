import { describe, expect, test } from "bun:test";
import type { ToolDispatchDescriptor } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import type { AgentEffect, AgentRisk } from "@cosmicdrift/kumiko-framework/engine";
import { isAlwaysApprovable, requiresApproval } from "../approval-requirement.ts";
import type { ProposedToolCall } from "../types.ts";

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

describe("isAlwaysApprovable", () => {
  const call: ProposedToolCall = {
    toolCallId: "c1",
    toolName: "adjust",
    handlerQn: "plan:write:adjust",
    risk: "mid",
    input: {},
    label: "Plan",
  };
  const table = (descriptor: ToolDispatchDescriptor) => new Map([["adjust", descriptor]]);

  test("only edit mode offers it, because no other mode applies the saved rule", () => {
    expect(isAlwaysApprovable("edit", [call], table(serverWrite("mid")), undefined)).toBe(true);
    expect(isAlwaysApprovable("approval", [call], table(serverWrite("mid")), undefined)).toBe(
      false,
    );
  });

  test("outbound, high-risk and consequence calls never offer it", () => {
    expect(
      isAlwaysApprovable("edit", [call], table(serverWrite("mid", "outbound")), undefined),
    ).toBe(false);
    expect(isAlwaysApprovable("edit", [call], table(serverWrite("high")), undefined)).toBe(false);
    const paid = { ...call, consequence: { kinds: ["costs"], text: "Costs money." } } as const;
    expect(isAlwaysApprovable("edit", [paid], table(serverWrite("mid")), undefined)).toBe(false);
  });

  test("a step that needs no approval does not hide it, an unknown tool does", () => {
    const openRecord = { ...call, toolCallId: "c2", toolName: "navigate" };
    const withClientTool = new Map<string, ToolDispatchDescriptor>([
      ["adjust", serverWrite("mid")],
      ["navigate", { kind: "client", op: "ask_user" }],
    ]);
    expect(isAlwaysApprovable("edit", [call, openRecord], withClientTool, undefined)).toBe(true);
    expect(
      isAlwaysApprovable("edit", [call, openRecord], table(serverWrite("mid")), undefined),
    ).toBe(false);
  });

  test("a call carrying an attachment label never offers it", () => {
    const labelled = () => true;
    expect(isAlwaysApprovable("edit", [call], table(serverWrite("mid")), labelled)).toBe(false);
  });
});
