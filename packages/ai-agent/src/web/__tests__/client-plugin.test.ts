import { describe, expect, test } from "bun:test";
import { AI_AGENT_FEATURE_NAME } from "../../constants.ts";
import { AI_AGENT_I18N } from "../../i18n/index.ts";
import { aiAgentClient } from "../client-plugin.ts";

describe("aiAgentClient", () => {
  test("carries the feature name and the AgentProvider", () => {
    const def = aiAgentClient();
    expect(def.name).toBe(AI_AGENT_FEATURE_NAME);
    expect(def.providers).toHaveLength(1);
  });

  test("pivots the per-key locale map to a per-locale translation table", () => {
    const def = aiAgentClient();
    const translations = def.translations as Record<string, Record<string, string>>;
    expect(translations["de"]?.["ai-agent.mode"]).toBe(AI_AGENT_I18N["ai-agent.mode"]?.de);
    expect(translations["en"]?.["ai-agent.mode"]).toBe(AI_AGENT_I18N["ai-agent.mode"]?.en);
    expect(Object.keys(translations)).toEqual(expect.arrayContaining(["de", "en"]));
  });
});
