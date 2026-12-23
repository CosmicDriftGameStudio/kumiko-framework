// Pipeline-engine unit tests: the perform boundary, the runner contract, defineStep guards.
// branch/forEach live in pipeline-sub-pipelines.test.ts, the boot-validator part in
// validate-projection-allowlist.test.ts.

import { describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import * as z from "zod";
import { InternalError } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { defineWriteHandler } from "../define-handler.ts";
import { defineStep } from "../define-step.ts";
import { stepsPipeline } from "../pipeline.ts";
import type { WriteEvent } from "../types/handlers.ts";
import { buildMinimalCtx } from "./_pipeline-test-utils.ts";

const access = { roles: ["User"] };
type Empty = Record<string, never>;

function invoke<TPayload, TResult>(
  def: {
    readonly name: string;
    readonly handler: (
      event: WriteEvent<TPayload>,
      ctx: ReturnType<typeof buildMinimalCtx>,
    ) => TResult;
  },
  payload: TPayload,
): TResult {
  return def.handler({ type: def.name, payload, user: TestUsers.admin }, buildMinimalCtx());
}

describe("pipeline engine (return / compute / registry guards)", () => {
  it("compiles a perform-block into a handler returning the resolver's WriteResult", async () => {
    const handlerDef = defineWriteHandler({
      name: "demo:noop",
      schema: z.object({ greeting: z.string() }),
      access,
      perform: stepsPipeline<{ greeting: string }, { echoed: string }>(({ event, r }) => [
        r.step.return(() => ({
          isSuccess: true as const,
          data: { echoed: event.payload.greeting },
        })),
      ]),
    });

    expect(typeof handlerDef.handler).toBe("function");
    expect(handlerDef.perform).toBeDefined();
    expect(handlerDef.perform?.__kind).toBe("pipeline");
    const result = await invoke(handlerDef, { greeting: "hello" });
    expect(result).toEqual({ isSuccess: true, data: { echoed: "hello" } });
  });

  it("supports a static (non-resolver) WriteResult passed to r.step.return", async () => {
    const handlerDef = defineWriteHandler({
      name: "demo:static",
      schema: z.object({}),
      access,
      perform: stepsPipeline<Empty, { ok: boolean }>(({ r }) => [
        r.step.return({ isSuccess: true as const, data: { ok: true } }),
      ]),
    });

    expect(await invoke(handlerDef, {})).toEqual({ isSuccess: true, data: { ok: true } });
  });

  it("preserves the free-form handler path unchanged", async () => {
    const handlerDef = defineWriteHandler({
      name: "demo:freeform",
      schema: z.object({ n: z.number() }),
      access,
      handler: async (event) => ({
        isSuccess: true as const,
        data: { doubled: event.payload.n * 2 },
      }),
    });

    expect(handlerDef.perform).toBeUndefined();
    const result = await invoke(handlerDef, { n: 21 });
    expect(result).toEqual({ isSuccess: true, data: { doubled: 42 } });
  });

  it("surfaces an explicit error when a pipeline ends without r.step.return", async () => {
    const handlerDef = defineWriteHandler({
      name: "demo:no-return",
      schema: z.object({}),
      access,
      perform: stepsPipeline<Empty, never>(() => []),
    });

    await expect(invoke(handlerDef, {})).rejects.toThrow(/r\.step\.return/);
  });

  it("threads compute results into subsequent step resolvers via steps.<name>", async () => {
    const handlerDef = defineWriteHandler({
      name: "demo:thread",
      schema: z.object({ base: z.number() }),
      access,
      perform: stepsPipeline<{ base: number }, { sum: number }>(({ event, r }) => [
        r.step.compute("offset", () => 10),
        r.step.compute("doubledBase", () => event.payload.base * 2),
        r.step.return(({ steps }) => ({
          isSuccess: true as const,
          data: { sum: (steps["offset"] as number) + (steps["doubledBase"] as number) },
        })),
      ]),
    });

    const result = await invoke(handlerDef, { base: 5 });
    expect(result).toEqual({ isSuccess: true, data: { sum: 20 } });
  });

  it("re-evaluates compute resolvers per pipeline run (not at build time)", async () => {
    let counter = 0;
    const handlerDef = defineWriteHandler({
      name: "demo:fresh",
      schema: z.object({}),
      access,
      perform: stepsPipeline<Empty, { tick: number }>(({ r }) => [
        r.step.compute("tick", () => ++counter),
        r.step.return(({ steps }) => ({
          isSuccess: true as const,
          data: { tick: steps["tick"] as number },
        })),
      ]),
    });

    const first = await invoke(handlerDef, {});
    const second = await invoke(handlerDef, {});
    expect(first).toEqual({ isSuccess: true, data: { tick: 1 } });
    expect(second).toEqual({ isSuccess: true, data: { tick: 2 } });
  });

  it("rejects a step with an unknown kind at runtime", async () => {
    const handlerDef = defineWriteHandler({
      name: "demo:unknown-kind",
      schema: z.object({}),
      access,
      // A never-registered kind simulates a typo in a future step-builder factory.
      perform: stepsPipeline<Empty, never>(() => [{ kind: "this-step-does-not-exist", args: {} }]),
    });

    await expect(invoke(handlerDef, {})).rejects.toThrow(
      /Unknown step kind "this-step-does-not-exist"/,
    );
  });

  it("defineWriteHandler throws a clear runtime error when both handler+perform are set", () => {
    // `as unknown as` bypasses the discriminated union so the runtime guard is under test.
    const conflictingDef = {
      name: "demo:both",
      schema: z.object({}),
      access,
      handler: async () => ({ isSuccess: true as const, data: {} }),
      perform: stepsPipeline<Empty, { ok: true }>(({ r }) => [
        r.step.return({ isSuccess: true as const, data: { ok: true } }),
      ]),
    } as unknown as Parameters<typeof defineWriteHandler>[0];
    expect(() => defineWriteHandler(conflictingDef)).toThrow(
      /both `handler` and `perform` are set/,
    );
  });

  it("defineStep throws when the same kind is registered with a different definition", () => {
    // Unique per run: a re-executed file in the same process must not hit its own registration.
    const kind = `test-only:duplicate-guard:${randomUUID()}`;
    defineStep({ kind, run: () => undefined });
    expect(() => defineStep({ kind, run: () => "different" })).toThrow(/already registered/);
  });

  // JSON.parse yields an untyped value, standing in for a JS caller that skipped the types.
  const returning = (name: string, json: string) =>
    defineWriteHandler({
      name,
      schema: z.object({}),
      access,
      perform: stepsPipeline<Empty, { ok: true }>(({ r }) => [
        r.step.return(() => JSON.parse(json)),
      ]),
    });

  it("rejects a return step whose resolver yields a non-WriteResult", async () => {
    const failure = await invoke(returning("demo:bad-return", '{"id":1}'), {}).catch(
      (e: unknown) => e,
    );

    expect(failure).toBeInstanceOf(InternalError);
    expect(failure).toMatchObject({
      message: expect.stringContaining(
        'Step "return" at index 0 must return a WriteResult, got object with keys [id]',
      ),
    });
  });

  it("accepts a return step whose resolver yields a failure WriteResult", async () => {
    const json = '{"isSuccess":false,"error":{"code":"x"}}';
    const result = await invoke(returning("demo:failure-return", json), {});
    expect(result.isSuccess).toBe(false);
  });
});
