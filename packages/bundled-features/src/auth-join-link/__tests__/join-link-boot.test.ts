import { describe, expect, test } from "bun:test";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { bootRuleViolationOf } from "../../shared/__tests__/boot-rule-violation-of.ts";
import { createAuthJoinLinkFeature } from "../feature.ts";

const joinLink = createAuthJoinLinkFeature({
  hmacSecret: "join-link-test-secret-0123456789abcdef",
});
const bootCheckWith = (auth: ReturnType<typeof createAuthEmailPasswordFeature>) => () => {
  for (const check of joinLink.bootChecks) check({ features: [auth, joinLink] });
};

describe("the open invite link", () => {
  test("violates the boot rule without the invite option", () => {
    const error = bootRuleViolationOf(bootCheckWith(createAuthEmailPasswordFeature()));
    expect(error.rule.id).toBe("auth-join-link/invite-not-mounted");
  });

  test("boots next to the invite option", () => {
    const auth = createAuthEmailPasswordFeature({
      invite: { appUrl: "https://app.example.com/invite" },
    });
    expect(bootCheckWith(auth)).not.toThrow();
  });
});
