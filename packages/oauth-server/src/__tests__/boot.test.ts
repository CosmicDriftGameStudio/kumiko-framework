import { describe, expect, test } from "bun:test";
import { createAgentToolsFeature } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createMcpServerFeature } from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { createPersonalAccessTokensFeature } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { createOauthServerFeature } from "../feature.ts";
import { createInMemoryMcpTokenPort } from "../testing.ts";

function oauthWith(scopes: readonly string[]) {
  return createOauthServerFeature({
    issuer: "https://app.example.test",
    scopes,
    mcpTokens: createInMemoryMcpTokenPort().port,
    clientResolver: async () => ({ ok: false, reason: "fetch_failed" }),
  });
}

function bootWith(scopes: readonly string[]) {
  return () =>
    validateBoot([
      createConfigFeature(),
      createTenantFeature(),
      createUserFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({
        scopes: { tokens: { label: "Tokens", read: ["personal-access-tokens:query:mine"] } },
        kinds: ["mcp"],
      }),
      createAgentToolsFeature(),
      createAuditFeature(),
      createMcpServerFeature(),
      oauthWith(scopes),
    ]);
}

describe("boot", () => {
  test("boot validates the i18n keys of the consent screen, so a missing title fails here", () => {
    expect(bootWith(["tokens:read"])).not.toThrow();
  });

  test("a scope outside the PAT catalog fails boot and names the scope", () => {
    expect(bootWith(["tokens:read", "nope:read"])).toThrow(/nope:read/);
  });
});
