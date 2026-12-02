import { describe, expect, test } from "bun:test";
import { PatHandlers } from "../../personal-access-tokens/web/constants.ts";
import { SessionHandlers } from "../../sessions/constants.ts";
import { REVOKE_ALL_SESSIONS_QN, REVOKE_PAT_TOKENS_OF_USER_QN } from "../index.ts";

describe("literal QNs of optional features", () => {
  test("match the real handler names", () => {
    expect(REVOKE_ALL_SESSIONS_QN).toBe(SessionHandlers.revokeAllForUser);
    expect(REVOKE_PAT_TOKENS_OF_USER_QN).toBe(PatHandlers.revokeForUser);
  });
});
