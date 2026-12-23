import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import type { ActionFormRedirect, ScreenDefinition } from "../types/screen.ts";
import { stubWrite, validateBoot } from "./boot-fixtures.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];

const form = (id: string, handler: string, field: string, rest: object = {}) =>
  ({
    id,
    type: "actionForm",
    handler,
    fields: { [field]: { type: "text" } },
    layout: { sections: [{ title: "x", fields: [field] }] },
    dormant: true,
    ...rest,
  }) as ScreenDefinition;

const writeStub = (r: Registrar, name: string, field: string) =>
  r.writeHandler(
    stubWrite(name, {
      schema: z.object({ [field]: z.string() }),
      access: { openToAll: { reason: "test fixture" } },
    }),
  );

describe("validateBoot — urlPrefillFields is derived, never authored", () => {
  test("a form screen that sets urlPrefillFields → Throw naming the screen", () => {
    const feature = defineFeature("billing", (r) => {
      r.screen(
        form("record-payment", "billing:write:payment:record", "iban", {
          urlPrefillFields: ["iban"],
        }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "record-payment" \(actionForm\) sets urlPrefillFields/,
    );
  });
});

describe("validateBoot — redirect handOff", () => {
  const withRedirect = (redirect: ActionFormRedirect) =>
    defineFeature("billing", (r) => {
      writeStub(r, "check", "code");
      writeStub(r, "confirm", "code");
      r.screen(form("step-two", "billing:write:confirm", "code"));
      r.screen(form("step-one", "billing:write:check", "code", { redirect }));
    });

  test("handOff without searchParams stops the boot", () => {
    expect(() => validateBoot([withRedirect({ screen: "step-two", handOff: true })])).toThrow(
      /handOff.*no searchParams/,
    );
  });

  test("handOff with searchParams boots", () => {
    const searchParams = { code: "code" };
    const redirect = { screen: "step-two", searchParams, handOff: true } as const;
    expect(() => validateBoot([withRedirect(redirect)])).not.toThrow();
  });
});

describe("validateBoot — linkPrefillFields", () => {
  test("a name that is no field of the form → Throw naming the field", () => {
    const feature = defineFeature("billing", (r) => {
      writeStub(r, "check", "iban");
      r.screen(
        form("record-payment", "billing:write:check", "iban", { linkPrefillFields: ["nope"] }),
      );
    });
    expect(() => validateBoot([feature])).toThrow(/linkPrefillFields names unknown field "nope"/);
  });
});
