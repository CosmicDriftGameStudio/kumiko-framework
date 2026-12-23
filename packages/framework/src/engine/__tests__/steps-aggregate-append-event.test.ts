import { beforeEach, describe, expect, it, mock } from "bun:test";
import { getStep } from "../define-step.ts";
import { buildAggregateAppendEventStep } from "../steps/aggregate-append-event.ts";
import type { PipelineCtx } from "../types/step.ts";

const mockUnsafeAppendEvent = mock();

const mockCtx = {
  events: { unsafeAppend: mockUnsafeAppendEvent },
  event: { type: "test", payload: {} },
  steps: {},
  scope: {},
} as unknown as PipelineCtx;

const args = {
  aggregateId: "abc-123",
  aggregateType: "widget",
  expectedVersion: 0,
  type: "widget:event:custom",
  payload: { note: "hello" },
};

const run = (stepArgs: object) => getStep("aggregate.appendEvent")!.run(stepArgs, mockCtx);

describe("buildAggregateAppendEventStep", () => {
  it("returns a StepInstance with kind aggregate.appendEvent", () => {
    expect(buildAggregateAppendEventStep(args).kind).toBe("aggregate.appendEvent");
  });

  it("accepts optional headers", () => {
    const headers = { correlationId: "corr-1" };
    const step = buildAggregateAppendEventStep({ ...args, headers });
    expect((step.args as { headers: Record<string, string> }).headers).toEqual({
      correlationId: "corr-1",
    });
  });
});

describe("aggregate.appendEvent run", () => {
  beforeEach(() => {
    mock.clearAllMocks();
  });

  it("calls ctx.events.unsafeAppend with resolved aggregateId and payload", async () => {
    expect(getStep("aggregate.appendEvent")).toBeDefined();
    await run(args);
    expect(mockUnsafeAppendEvent).toHaveBeenCalledTimes(1);
    expect(mockUnsafeAppendEvent.mock.calls[0]![0]).toMatchObject(args);
  });

  it("resolves function resolvers before calling unsafeAppendEvent", async () => {
    const idFn = mock(() => "dynamic-id");
    const payloadFn = mock(() => ({ note: "dynamic" }));
    const headersFn = mock(() => ({ key: "val" }));

    await run({ ...args, aggregateId: idFn, payload: payloadFn, headers: headersFn });

    for (const resolver of [idFn, payloadFn, headersFn]) {
      expect(resolver).toHaveBeenCalledWith(mockCtx);
    }
    expect(mockUnsafeAppendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        aggregateId: "dynamic-id",
        payload: { note: "dynamic" },
        headers: { key: "val" },
      }),
    );
  });

  it("omits headers from the event when headers resolver is undefined", async () => {
    await run(args);
    expect(mockUnsafeAppendEvent.mock.calls[0]![0].headers).toBeUndefined();
  });
});
