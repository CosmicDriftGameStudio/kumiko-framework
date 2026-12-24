import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { handlerFieldLabelKey, handlerTitleKey } from "../../i18n/required-surface-keys.ts";
import {
  type HandlerFieldReference,
  handlerFieldReference,
  handlerFieldReferences,
  readHandlerFieldReference,
  readHandlerFieldReferences,
} from "../handler-field-references.ts";

test("handler title and field label keys extend the handler QN", () => {
  expect(handlerTitleKey("channel-texts:write:generate")).toBe(
    "channel-texts:write:generate:title",
  );
  expect(handlerFieldLabelKey("channel-texts:write:generate", "vehicleId")).toBe(
    "channel-texts:write:generate:field:vehicleId",
  );
});

const text = z.string();
const vehicle = { references: "vehicle" };
const channelByKey = { references: { entity: "channel", by: "key" } };
const vehicleId = { entity: "vehicle", by: undefined, multiple: false };
const channelKey = { entity: "channel", by: "key", multiple: false };

describe("handlerFieldReference", () => {
  const vehicleIds = { ...vehicleId, multiple: true };
  test.each<[string, z.ZodType, HandlerFieldReference]>([
    ["meta on the field", text.meta(vehicle), vehicleId],
    ["meta inside optional", text.meta(vehicle).optional(), vehicleId],
    ["meta on the optional wrapper", text.optional().meta(vehicle), vehicleId],
    ["meta inside nullable", text.meta(vehicle).nullable(), vehicleId],
    ["meta inside default", text.meta(vehicle).default("x"), vehicleId],
    ["the object form with a business key", text.meta(channelByKey), channelKey],
    [
      "the object form without a business key",
      text.meta({ references: { entity: "channel" } }),
      { ...channelKey, by: undefined },
    ],
    ["meta on an array", z.array(text).meta(channelByKey), { ...channelKey, multiple: true }],
    ["meta on an array element", z.array(text.meta(vehicle)), vehicleIds],
    ["an optional array", z.array(text).meta(vehicle).optional(), vehicleIds],
    ["meta outside an optional array", z.array(text).optional().meta(vehicle), vehicleIds],
    ["optional elements", z.array(text.meta(vehicle).optional()).optional(), vehicleIds],
  ])("reads %s", (_case, field, expected) => {
    expect(handlerFieldReference(z.object({ field }), "field")).toEqual(expected);
  });

  test("sees through a wrapped object schema, finds nothing elsewhere", () => {
    const schema = z.object({ field: text.meta(vehicle), plain: text });
    expect(handlerFieldReference(schema.nullable(), "field")).toEqual(vehicleId);
    expect(handlerFieldReference(schema, "plain")).toBeUndefined();
    expect(handlerFieldReference(schema, "missing")).toBeUndefined();
    expect(readHandlerFieldReference(schema, "missing").kind).toBe("none");
    expect(handlerFieldReference(text, "field")).toBeUndefined();
  });

  test.each<[string, unknown]>([
    ["a number", 42],
    ["an empty name", ""],
    ["no entity", { by: "key" }],
    ["a non-string entity", { entity: 3 }],
    ["a non-string key", { entity: "x", by: 1 }],
    ["a misspelled key", { entity: "x", bY: "key" }],
  ])("malformed meta (%s) is undefined publicly but invalid for the boot reader", (_case, bad) => {
    const schema = z.object({ field: text.meta({ references: bad }) });
    expect(handlerFieldReference(schema, "field")).toBeUndefined();
    expect(readHandlerFieldReference(schema, "field").kind).toBe("invalid");
  });
});

describe("readHandlerFieldReferences (nested)", () => {
  const field = (name: string) => ({ kind: "field" as const, name });
  const channel = z.object({ channelKey: text.meta(channelByKey) });

  test.each<[string, z.ZodType, ReturnType<typeof handlerFieldReferences>]>([
    [
      "a top-level field",
      z.object({ customerId: text.meta({ references: "customer" }) }),
      [
        {
          path: "customerId",
          segments: [field("customerId")],
          reference: { entity: "customer", by: undefined, multiple: false },
        },
      ],
    ],
    [
      "a field inside an array of objects",
      z.object({ channels: z.array(channel) }),
      [
        {
          path: "channels[].channelKey",
          segments: [field("channels"), { kind: "element" }, field("channelKey")],
          reference: channelKey,
        },
      ],
    ],
    [
      "a leaf array, whose path stays at the field",
      z.object({ rows: z.array(z.object({ keys: z.array(text).meta(channelByKey) })) }),
      [
        {
          path: "rows[].keys",
          segments: [field("rows"), { kind: "element" }, field("keys")],
          reference: { ...channelKey, multiple: true },
        },
      ],
    ],
    [
      "record keys and fields in record values",
      z.object({
        labels: z.record(text.meta(channelByKey), text),
        byLocale: z.record(text, channel),
      }),
      [
        {
          path: "labels{key}",
          segments: [field("labels"), { kind: "recordKey" }],
          reference: channelKey,
        },
        {
          path: "byLocale{}.channelKey",
          segments: [field("byLocale"), { kind: "recordValue" }, field("channelKey")],
          reference: channelKey,
        },
      ],
    ],
  ])("finds %s", (_case, schema, expected) => {
    expect(handlerFieldReferences(schema)).toEqual(expected);
  });

  test("walks through optional and nullable wrappers outside and inside", () => {
    const optionalKey = z.object({ channelKey: text.meta(channelByKey).optional() });
    const schema = z.object({
      channels: z.array(optionalKey.nullable()).optional(),
      nested: z.object({ key: text.optional().meta(channelByKey) }).optional(),
    });
    expect(handlerFieldReferences(schema).map((entry) => entry.path)).toEqual([
      "channels[].channelKey",
      "nested.key",
    ]);
  });

  test("keeps invalid meta of a nested field as an invalid reading", () => {
    const invalid = z.object({ channelKey: text.meta({ references: 42 }) });
    const schema = z.object({ channels: z.array(invalid) });
    expect(readHandlerFieldReferences(schema)).toMatchObject([
      { path: "channels[].channelKey", reading: { kind: "invalid", raw: 42 } },
    ]);
    expect(handlerFieldReferences(schema)).toEqual([]);
  });

  test("returns nothing for non-object schemas and stops at z.lazy", () => {
    expect(readHandlerFieldReferences(text)).toEqual([]);
    expect(readHandlerFieldReferences(z.object({ later: z.lazy(() => channel) }))).toEqual([]);
  });
});
