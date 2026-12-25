// `authorId` on ai-agent-turn carries no annotation of its own (`payload` is
// `personal: { of: "authorId" }`) — the framework's field-name heuristic
// (pii-retention.ts) flags any unannotated `authorId` column as a
// user-reference-typical name and, once user-data-rights is mounted, the V3
// boot guard (validateGdprPiiHookCoverage) throws unless an EXT_USER_DATA
// hook is registered for the entity. `authorId` is now `personal: "ref"` —
// a plain FK into `user` with no content of its own, so it triggers no
// encryption but still carries Art.17 obligations. Same rule as in
// prompt-store.

import { describe, expect, spyOn, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import {
  type AgentHandlerHints,
  defineFeature,
  EXT_USER_DATA,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { promptStoreFeature, promptStoreUserDataFeature } from "@cosmicdrift/kumiko-prompt-store";
import * as z from "zod";
import {
  aiAgentConversationDeleteHook,
  aiAgentConversationExportHook,
} from "../hooks/ai-agent-conversation.userdata-hook.ts";
import {
  aiAgentTurnDeleteHook,
  aiAgentTurnExportHook,
} from "../hooks/ai-agent-turn.userdata-hook.ts";
import { aiAgentTurnEntity, aiAgentUserDataFeature, createAiAgentFeature } from "../index.ts";

function baseFeatures() {
  return [
    createConfigFeature(),
    createTenantFeature(),
    createUserFeature(),
    createAuthFoundationFeature(),
    createPersonalAccessTokensFeature({ scopes: {} }),
    createSessionsFeature(),
    createDataRetentionFeature(),
    createComplianceProfilesFeature(),
    createFilesFeature(),
    createUserDataRightsFeature(),
    createUserDataRightsDefaultsFeature(),
    aiFoundationFeature,
    promptStoreFeature,
    promptStoreUserDataFeature,
    createCapCounterFeature(),
  ];
}

describe("ai-agent GDPR boot coverage", () => {
  test("authorId is subjectRef — carries Art.17 obligations without encrypting", () => {
    const authorId = aiAgentTurnEntity.fields.authorId as { subjectRef?: true };
    expect(authorId.subjectRef).toBe(true);
  });

  test("ai-agent + ai-agent-user-data + user-data-rights → boot succeeds", () => {
    expect(() =>
      validateBoot([...baseFeatures(), createAiAgentFeature(), aiAgentUserDataFeature]),
    ).not.toThrow();
  });

  test("ai-agent + user-data-rights WITHOUT ai-agent-user-data → V3 guard throws", () => {
    expect(() => validateBoot([...baseFeatures(), createAiAgentFeature()])).toThrow(
      /has user-subject fields \(payload, authorId\)/,
    );
  });

  test("dropping the ai-agent-permission registration from ai-agent-user-data fails the V3 guard", () => {
    const withoutPermissionHook = defineFeature("ai-agent-user-data", (r) => {
      r.requires({ features: ["ai-agent", "user-data-rights"] });
      r.applyExtension({
        name: EXT_USER_DATA,
        entity: "ai-agent-turn",
        export: aiAgentTurnExportHook,
        delete: aiAgentTurnDeleteHook,
      });
      r.applyExtension({
        name: EXT_USER_DATA,
        entity: "ai-agent-conversation",
        export: aiAgentConversationExportHook,
        delete: aiAgentConversationDeleteHook,
      });
    });

    expect(() =>
      validateBoot([...baseFeatures(), createAiAgentFeature(), withoutPermissionHook]),
    ).toThrow(/ai-agent-permission/);
  });

  test("boot no longer warns that authorId has no personal annotation", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    try {
      validateBoot([...baseFeatures(), createAiAgentFeature(), aiAgentUserDataFeature]);
      const staleWarning = warnSpy.mock.calls.find(
        (args: unknown[]) =>
          String(args[0]).includes("authorId") &&
          String(args[0]).includes("no personal annotation"),
      );
      expect(staleWarning).toBeUndefined();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("ai-agent tokenMeterCapName boot check", () => {
  test("rejects the agent's own enforced cap name", () => {
    expect(() => createAiAgentFeature({ tokenMeterCapName: "ai-agent.tokens" })).toThrow(
      /tokenMeterCapName must not be "ai-agent.tokens"/,
    );
  });

  test("rejects an empty name and accepts another cap", () => {
    expect(() => createAiAgentFeature({ tokenMeterCapName: "" })).toThrow(/must not be an empty/);
    expect(() => createAiAgentFeature({ tokenMeterCapName: "tenant.llm-tokens" })).not.toThrow();
  });
});

describe("ai-agent proposal-effect boot check", () => {
  function bootWithPlanWrite(agent: AgentHandlerHints) {
    const planFeature = defineFeature("plan-suggestions", (r) => {
      r.writeHandler({
        name: "adjust-plan",
        schema: z.object({}),
        access: { roles: ["Admin"] },
        description: "Change a suggested plan step.",
        agent,
        handler: async () => ({ isSuccess: true as const, data: {} }),
      });
    });
    return () =>
      validateBoot([
        ...baseFeatures(),
        createAiAgentFeature(),
        aiAgentUserDataFeature,
        planFeature,
      ]);
  }

  test("a low-risk proposal write boots", () => {
    expect(bootWithPlanWrite({ risk: "low", effect: "proposal" })).not.toThrow();
  });

  test("a mid-risk proposal write fails boot", () => {
    expect(bootWithPlanWrite({ risk: "mid", effect: "proposal" })).toThrow(
      /plan-suggestions:write:adjust-plan/,
    );
  });

  test("a high-risk proposal write fails boot", () => {
    expect(bootWithPlanWrite({ risk: "high", effect: "proposal" })).toThrow(/agent.risk "high"/);
  });
});
