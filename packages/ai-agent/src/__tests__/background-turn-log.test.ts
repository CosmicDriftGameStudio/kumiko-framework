// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A failed background run logs only error name, code and HTTP status: a provider message can echo
// prompt content, so it must never reach the log.

import { describe, expect, test } from "bun:test";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { createBackgroundTurnRunner } from "../background-turn.ts";
import { callerAccessFor } from "../constants.ts";

const SECRET = "secret prompt content echoed by the provider";

class ProviderHttpError extends Error {
  readonly httpStatus = 429;
  readonly code = "rate_limited";
}

describe("a background run that fails with a provider error", () => {
  test("logs name, code and HTTP status but not the message", async () => {
    const logged: Record<string, unknown>[] = [];
    const ctx = {
      user: { id: "caller", tenantId: "tenant-1", roles: ["TenantAdmin"] },
      auth: {
        resolveActiveMembership: async () => {
          throw new ProviderHttpError(SECRET);
        },
      },
      obs: {
        log: {
          error: (_message: string, fields: Record<string, unknown>) => logged.push(fields),
        },
      },
    } as unknown as HandlerContext;
    const options = {
      callerAccess: callerAccessFor(["User"]),
    } as unknown as Parameters<typeof createBackgroundTurnRunner>[0];

    const result = await createBackgroundTurnRunner(options)(ctx, {
      memberId: "member-1",
      locale: "en-US",
      conversationId: "conversation-1",
      title: "Draft",
      prompt: "Prepare a note",
    });

    expect(result.status).toBe("failed");
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      errorName: "Error",
      errorCode: "rate_limited",
      httpStatus: 429,
    });
    expect(JSON.stringify(logged[0])).not.toContain(SECRET);
  });
});
