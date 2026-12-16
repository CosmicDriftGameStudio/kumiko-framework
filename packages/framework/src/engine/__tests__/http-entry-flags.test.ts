import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { defineWriteHandler } from "../define-handler.ts";

const flagged = {
  schema: z.object({ topic: z.string() }),
  access: { roles: ["User"] },
  dispatchOnly: true,
  runsWhenFeatureOff: true,
  handler: async () => ({ isSuccess: true as const, data: {} }),
} as const;

describe("http entry flags reach the registered write handler", () => {
  test("a handler registered directly with r.writeHandler keeps dispatchOnly and runsWhenFeatureOff", () => {
    const feature = defineFeature("flagsdirect", (r) => {
      r.writeHandler({ name: "revoke", ...flagged });
    });
    const registered = feature.writeHandlers["revoke"];
    expect(registered?.dispatchOnly).toBe(true);
    expect(registered?.runsWhenFeatureOff).toBe(true);
  });

  test("defineWriteHandler keeps dispatchOnly and runsWhenFeatureOff", () => {
    const def = defineWriteHandler({ name: "revoke", ...flagged });
    expect(def.dispatchOnly).toBe(true);
    expect(def.runsWhenFeatureOff).toBe(true);
  });

  test("absent flags stay absent", () => {
    const def = defineWriteHandler({
      name: "plain",
      schema: z.object({}),
      access: { roles: ["User"] },
      handler: async () => ({ isSuccess: true as const, data: {} }),
    });
    expect("dispatchOnly" in def).toBe(false);
    expect("runsWhenFeatureOff" in def).toBe(false);
  });
});
