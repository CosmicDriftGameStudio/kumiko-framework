import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { stubQuery, textEntity } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { validateBoot } from "../index.ts";

const OPEN_ACCESS = { openToAll: { reason: "boot-validator test handler" } } as const;

const entityFeature = (featureName: string, entity: string, field: string) =>
  defineFeature(featureName, (r) => {
    r.entity(textEntity(entity, [field]));
  });
const vehicleFeature = entityFeature("fleet", "vehicle", "name");
const channelFeature = entityFeature("channels", "channel", "key");

const planner = (shape: z.ZodRawShape) =>
  defineFeature("planner", (r) => {
    r.writeHandler({
      name: "plan",
      schema: z.object(shape),
      handler: async () => ({ isSuccess: true as const, data: {} }),
      access: OPEN_ACCESS,
    });
  });

const vehicleConsumer = (references: string) =>
  planner({ vehicleId: z.string().meta({ references }).optional() });
const keyedConsumer = (references: unknown) =>
  planner({ channelKeys: z.string().meta({ references }) });
const nestedConsumer = (references: unknown) =>
  planner({ channels: z.array(z.object({ channelKey: z.string().meta({ references }) })) });

const byKey = { entity: "channels:channel", by: "key" };

describe("validateBoot — handler field references meta", () => {
  test("rejects a references value naming no registered entity", () => {
    expect(() => validateBoot([vehicleFeature, vehicleConsumer("nope")])).toThrow(
      /vehicleId.*references: "nope".*not a registered entity/s,
    );
  });

  test("accepts feature-qualified reference to an existing entity", () => {
    expect(() => validateBoot([vehicleFeature, vehicleConsumer("fleet:vehicle")])).not.toThrow();
  });

  test("accepts a local entity reference", () => {
    const feature = defineFeature("fleet", (r) => {
      r.entity(textEntity("vehicle", ["name"]));
      r.queryHandler(
        stubQuery("find", {
          schema: z.object({ vehicleId: z.string().meta({ references: "vehicle" }) }),
          access: OPEN_ACCESS,
          result: {},
        }),
      );
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("accepts by on an existing target field", () => {
    expect(() => validateBoot([channelFeature, keyedConsumer(byKey)])).not.toThrow();
  });

  test("accepts an array field with by and a cross-feature entity", () => {
    const feature = planner({ channelKeys: z.array(z.string()).meta({ references: byKey }) });
    expect(() => validateBoot([channelFeature, feature])).not.toThrow();
  });

  test("rejects by naming a field the target entity does not have", () => {
    const feature = keyedConsumer({ entity: "channels:channel", by: "slug" });
    expect(() => validateBoot([channelFeature, feature])).toThrow(
      /channelKeys.*"plan".*"channels:channel" by "slug".*no field "slug"/s,
    );
  });

  test.each<[string, unknown]>([
    ["an object without entity", { by: "key" }],
    ["a number", 42],
    ["a misspelled by key", { entity: "channels:channel", bY: "key" }],
  ])("rejects an invalid references meta: %s", (_name, references) => {
    expect(() => validateBoot([channelFeature, keyedConsumer(references)])).toThrow(
      /channelKeys.*invalid meta references/s,
    );
  });
});

describe("validateBoot — nested handler field references", () => {
  test.each<[string, unknown, RegExp]>([
    [
      "an unknown entity",
      "nope",
      /Input field "channels\[\]\.channelKey" of write handler "plan".*not a registered entity/s,
    ],
    [
      "an unknown by field",
      { entity: "channels:channel", by: "nope" },
      /Input field "channels\[\]\.channelKey".*no field "nope"/s,
    ],
    ["invalid meta", 42, /Input field "channels\[\]\.channelKey".*invalid meta references/s],
  ])("names the nested path for %s", (_name, references, message) => {
    expect(() => validateBoot([channelFeature, nestedConsumer(references)])).toThrow(message);
  });

  test("accepts a valid nested reference", () => {
    expect(() => validateBoot([channelFeature, nestedConsumer(byKey)])).not.toThrow();
  });
});
