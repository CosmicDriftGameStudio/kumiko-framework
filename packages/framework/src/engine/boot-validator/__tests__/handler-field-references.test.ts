import { expect, test } from "bun:test";
import * as z from "zod";
import { stubQuery, stubWrite, textEntity } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { validateBoot } from "../index.ts";

const channels = defineFeature("channels", (r) => {
  r.entity(textEntity("channel", ["key"]));
});
const bootingPlan = (shape: z.ZodRawShape) => () => {
  const planner = defineFeature("planner", (r) => {
    r.writeHandler(stubWrite("plan", { schema: z.object(shape) }));
  });
  validateBoot([channels, planner]);
};

const text = (references: unknown) => z.string().meta({ references });
const flat = (references: unknown) => bootingPlan({ channelKeys: text(references) });
const nested = (references: unknown) =>
  bootingPlan({ channels: z.array(z.object({ channelKey: text(references) })) });

const entity = "channels:channel";
const byKey = { entity, by: "key" };

test.each<[string, () => void]>([
  ["a feature-qualified entity", bootingPlan({ channelId: text(entity).optional() })],
  ["by on an existing target field", flat(byKey)],
  ["an array field", bootingPlan({ channelKeys: z.array(z.string()).meta({ references: byKey }) })],
  ["a nested field", nested(byKey)],
])("accepts %s", (_name, boot) => {
  expect(boot).not.toThrow();
});

test("accepts a local entity on a query handler", () => {
  const fleet = defineFeature("fleet", (r) => {
    r.entity(textEntity("vehicle", ["name"]));
    const schema = z.object({ vehicleId: text("vehicle") });
    r.queryHandler(stubQuery("find", { schema, result: {} }));
  });
  expect(() => validateBoot([fleet])).not.toThrow();
});

test.each<[string, () => void, RegExp]>([
  [
    "an unregistered entity",
    bootingPlan({ channelId: text("nope").optional() }),
    /channelId.*references: "nope".*not a registered entity/s,
  ],
  [
    "by on a field the target does not have",
    flat({ entity, by: "slug" }),
    /channelKeys.*"plan".*"channels:channel" by "slug".*no field "slug"/s,
  ],
  ["an object without entity", flat({ by: "key" }), /channelKeys.*invalid meta references/s],
  ["a number", flat(42), /channelKeys.*invalid meta references/s],
  ["a misspelled by", flat({ entity, bY: "key" }), /channelKeys.*invalid meta references/s],
  [
    "a nested unregistered entity",
    nested("nope"),
    /Input field "channels\[\]\.channelKey" of write handler "plan".*not a registered entity/s,
  ],
  [
    "a nested unknown by field",
    nested({ entity, by: "nope" }),
    /Input field "channels\[\]\.channelKey".*no field "nope"/s,
  ],
  [
    "nested invalid meta",
    nested(42),
    /Input field "channels\[\]\.channelKey".*invalid meta references/s,
  ],
])("rejects %s", (_name, boot, message) => {
  expect(boot).toThrow(message);
});
