import { describe, expect, test } from "bun:test";
import { runStartChecks } from "@cosmicdrift/kumiko-framework/engine";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { bootRuleViolationOf } from "../../shared/__tests__/boot-rule-violation-of.ts";
import { createAuthJoinLinkFeature } from "../feature.ts";

const joinLink = createAuthJoinLinkFeature({
  hmacSecret: "join-link-test-secret-0123456789abcdef",
});
const startWith = (auth: ReturnType<typeof createAuthEmailPasswordFeature>) => () =>
  runStartChecks([auth, joinLink]);

describe("the open invite link", () => {
  test("keeps the server from starting without the invite option", () => {
    const error = bootRuleViolationOf(startWith(createAuthEmailPasswordFeature()));
    expect(error.rule.id).toBe("auth-join-link/invite-not-mounted");
  });

  test("asks nothing of schema tooling, which composes without the server's options", () => {
    expect(joinLink.bootChecks).toEqual([]);
  });

  test("starts next to the invite option", () => {
    const auth = createAuthEmailPasswordFeature({
      invite: { appUrl: "https://app.example.com/invite" },
    });
    expect(startWith(auth)).not.toThrow();
  });
});
