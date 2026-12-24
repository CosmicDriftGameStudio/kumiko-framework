import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { requiredKeysFromFeature } from "../../i18n/required-surface-keys.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createSelectField } from "../factories.ts";
import type { ActionFormScreenDefinition } from "../types/screen.ts";
import { appSchemaOf } from "./_schema-fixtures.ts";
import { booting, screenOf, stubQuery, stubWrite } from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";

type Registrar = Parameters<Parameters<typeof booting>[1]>[0];

const form = (rest: Partial<ActionFormScreenDefinition>) => (r: Registrar) => {
  const options = ["open", "done"] as const;
  r.entity(
    createEntity({
      name: "order",
      fields: { status: createSelectField({ options }), note: plaintextText },
    }),
  );
  r.queryHandler(stubQuery("settings", { result: {} }));
  r.queryHandler(
    stubQuery("tenant-settings", { schema: z.object({ tenantId: z.string() }), result: {} }),
  );
  r.writeHandler(
    stubWrite("set-status", { schema: z.object({ status: z.string(), comment: z.string() }) }),
  );
  r.screen({
    id: "set-status",
    type: "actionForm",
    handler: "shop:write:set-status",
    fields: { status: { type: "select", options }, comment: { type: "text" } },
    layout: { sections: [{ fields: ["status", "comment"] }] },
    ...rest,
  });
};
const load = (rest: object, query = "shop:query:settings") => ({ load: { query, ...rest } });

describe("actionForm boot", () => {
  test.each<[string, Partial<ActionFormScreenDefinition>]>([
    ["labelEntity of the same feature", { labelEntity: "order" }],
    ["load.singleton", load({ singleton: true })],
    ["load.idParam", load({ idParam: "tenantId" })],
  ])("passes with %s", (_case, rest) => {
    expect(booting("shop", form(rest))).not.toThrow();
  });

  test.each<[string, Partial<ActionFormScreenDefinition>, RegExp]>([
    [
      "an unknown labelEntity",
      { labelEntity: "invoice" },
      /labelEntity "invoice" is not an entity of this feature/,
    ],
    [
      "load.singleton and load.idParam",
      load({ singleton: true, idParam: "tenantId" }),
      /Screen "set-status" \(actionForm\) sets both load\.singleton: true and load\.idParam/,
    ],
    [
      "load.singleton on a query that requires input",
      load({ singleton: true }, "shop:query:tenant-settings"),
      /load\.singleton query "shop:query:tenant-settings" requires input/,
    ],
  ])("fails with %s", (_case, rest, message) => {
    expect(booting("shop", form(rest))).toThrow(message);
  });
});

describe("actionForm labelEntity", () => {
  const shop = (rest: Partial<ActionFormScreenDefinition>) => defineFeature("shop", form(rest));
  const projected = (rest: Partial<ActionFormScreenDefinition>) =>
    screenOf(appSchemaOf([shop(rest)]).features[0]?.screens ?? [], "set-status", "actionForm");
  const requiredKeys = (rest: Partial<ActionFormScreenDefinition>) =>
    requiredKeysFromFeature(shop(rest)).filter((key) => key !== "screen:set-status.title");

  test("the app schema names the form fields the entity declares", () => {
    expect(projected({ labelEntity: "order" })).toHaveProperty("labelEntityFields", ["status"]);
    expect(projected({})).not.toHaveProperty("labelEntityFields");
  });

  test("shared fields use the entity key, others the action form key, fieldLabels win", () => {
    const comment = "shop:entity:__action-form__:field:comment";
    expect(requiredKeys({ labelEntity: "order" })).toEqual([
      "shop:entity:order:field:status",
      comment,
    ]);
    const fieldLabels = { status: "shop:set-status.status" };
    expect(requiredKeys({ labelEntity: "order", fieldLabels })).toEqual([
      "shop:set-status.status",
      comment,
    ]);
  });
});
