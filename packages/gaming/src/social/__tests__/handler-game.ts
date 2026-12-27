import { defineFeature, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import type { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import type { SocialContext } from "../context.ts";

type TestUser = ReturnType<typeof createTestUser>;

/** A handler that runs whatever the test passes, inside a real request and its transaction. */
export function createHandlerGame() {
  let next: (ctx: SocialContext) => Promise<unknown> = async () => null;
  const feature = defineFeature("test-social-run", (r) => {
    r.writeHandler(
      defineWriteHandler({
        name: "run",
        schema: z.object({}),
        access: { openToAll: { reason: "test handler of the social block" } },
        description: "Runs one function of the social block.",
        agent: { expose: false },
        handler: async (_event, ctx) => ({
          isSuccess: true as const,
          data: { value: (await next(ctx)) ?? null },
        }),
      }),
    );
  });

  async function run<Value>(
    stack: TestStack,
    as: TestUser,
    action: (ctx: SocialContext) => Promise<Value>,
  ): Promise<Value> {
    next = action;
    const data = await stack.http.writeOk<{ readonly value: Value }>(
      "test-social-run:write:run",
      {},
      as,
    );
    return data.value;
  }

  return { feature, run };
}
