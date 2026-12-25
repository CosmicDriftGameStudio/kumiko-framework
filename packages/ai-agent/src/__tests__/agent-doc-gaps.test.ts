import { describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { findAgentDocGaps } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAiAgentFeature } from "../index.ts";

const AGENT_FEATURE = createAiAgentFeature();

// The agent must never see its own control plane: with approve/set-permission
// in the tool catalog it could release its own proposals and bypass the human
// approval gate. Assert the explicit opt-out (not just the resolved default)
// so dropping the field is noticed.
const AGENT_WRITE_CONTROL_PLANE = [
  "approve",
  "approve-always",
  "reject",
  "set-permission",
  "transcribe",
  "live-transcription-start",
  "live-transcription-book",
  "speak",
] as const;

const AGENT_QUERY_CONTROL_PLANE = [
  "ai-agent-turn:list",
  "ai-agent-tool-call:list",
  "ai-agent-permission:list",
  "ai-agent-conversation:list",
] as const;

const FOUNDATION_QUERY_CONTROL_PLANE = ["provider-catalog", "ai-calls"] as const;

describe("ai-agent agent-manifest doc coverage", () => {
  test("createAiAgentFeature() + aiFoundationFeature expose 0 doc gaps", () => {
    const gaps = findAgentDocGaps([AGENT_FEATURE, aiFoundationFeature]);
    expect(gaps).toEqual([]);
  });

  test("approval and permission handlers are explicitly hidden from the agent tool catalog", () => {
    for (const name of AGENT_WRITE_CONTROL_PLANE) {
      expect(AGENT_FEATURE.writeHandlers?.[name]?.agent?.expose, name).toBe(false);
    }
    for (const name of AGENT_QUERY_CONTROL_PLANE) {
      expect(AGENT_FEATURE.queryHandlers?.[name]?.agent?.expose, name).toBe(false);
    }
    for (const name of FOUNDATION_QUERY_CONTROL_PLANE) {
      expect(aiFoundationFeature.queryHandlers?.[name]?.agent?.expose, name).toBe(false);
    }
  });
});
