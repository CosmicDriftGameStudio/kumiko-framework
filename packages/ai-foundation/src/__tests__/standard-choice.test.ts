import { describe, expect, test } from "bun:test";
import type { ConnectionCtx } from "../connections/resolver.ts";
import { modelForConnection, type PickedModel } from "../standard-choice.ts";

// The adapter below never reads it.
const ctx = {} as unknown as ConnectionCtx;
const scope = { tenantId: "tenant", connectionId: "connection", catalog: undefined };

function pick(picked: PickedModel, defaultModel?: string) {
  const adapter = {
    capabilitiesFor: async (_ctx: ConnectionCtx, _scope: unknown, model: string) =>
      model === "known" ? {} : undefined,
    ...(defaultModel !== undefined && { defaultModel }),
  };
  return modelForConnection(ctx, adapter, scope, picked);
}

describe("modelForConnection", () => {
  test("uses the adapter's default without a model", async () => {
    expect(await pick({ model: undefined }, "default")).toBe("default");
  });

  test("keeps a chosen model the adapter does not know", async () => {
    expect(await pick({ model: "unknown" }, "default")).toBe("unknown");
  });

  test("keeps an inherited model the adapter knows", async () => {
    expect(await pick({ model: "known", modelInherited: true }, "default")).toBe("known");
  });

  test("replaces an unknown inherited model with the adapter's default", async () => {
    expect(await pick({ model: "unknown", modelInherited: true }, "default")).toBe("default");
  });

  test("has no model for an unknown inherited one without a default", async () => {
    expect(await pick({ model: "unknown", modelInherited: true })).toBeUndefined();
  });
});
