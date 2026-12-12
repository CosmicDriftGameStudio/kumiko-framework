import { describe, expect, test } from "bun:test";
import { QnTypes, qn } from "@cosmicdrift/kumiko-framework/engine";
import { revokePatForUserWrite } from "../../personal-access-tokens/handlers/revoke-for-user.write.ts";
import { PAT_FEATURE } from "../../personal-access-tokens/web/constants.ts";
import { SessionHandlers } from "../../sessions/constants.ts";
import { REVOKE_ALL_SESSIONS_QN, REVOKE_PAT_TOKENS_OF_USER_QN } from "../index.ts";

describe("literal QNs of optional features", () => {
  test("match the real handler names", () => {
    expect(REVOKE_ALL_SESSIONS_QN).toBe(SessionHandlers.revokeAllForUser);
    expect(REVOKE_PAT_TOKENS_OF_USER_QN).toBe(
      qn(PAT_FEATURE, QnTypes.write, revokePatForUserWrite.name),
    );
  });
});
