import { expect, test } from "bun:test";
import type { WriteHandlerDef } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { agentInputJsonSchema, handlerInputJsonSchema } from "../handler-schema.ts";

const planVisit: WriteHandlerDef = {
  name: "visit:plan",
  schema: z.object({
    contractId: z.uuid(),
    days: z.array(z.iso.date().nullable()),
    startsAt: z.iso.datetime(),
    color: z.string().regex(/^#[0-9a-f]{6}$/),
    pattern: z.string(),
  }),
  handler: async () => ({ isSuccess: true, data: {} }),
  access: { roles: ["admin"] },
  description: "Plan a visit.",
};

test("the agent schema drops the dialect and the patterns that only repeat uuid and date", () => {
  expect(agentInputJsonSchema(planVisit)).toEqual({
    type: "object",
    properties: {
      contractId: { type: "string", format: "uuid" },
      days: {
        type: "array",
        items: { anyOf: [{ type: "string", format: "date" }, { type: "null" }] },
      },
      startsAt: { type: "string", format: "date-time", pattern: expect.stringContaining("Z") },
      color: { type: "string", pattern: "^#[0-9a-f]{6}$" },
      pattern: { type: "string" },
    },
    required: ["contractId", "days", "startsAt", "color", "pattern"],
  });
});

test("the schema for the API docs stays complete", () => {
  const full = handlerInputJsonSchema(planVisit);
  expect(full).toHaveProperty("$schema");
  expect(full).toHaveProperty("properties.contractId.pattern");
});
