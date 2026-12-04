import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

function bootWithTone(tone: string) {
  const features = [
    defineFeature("app", (r) => {
      registerStubQueryHandler(r, "foo:detail");
      r.screen({
        id: "x",
        type: "projectionDetail",
        query: "app:query:foo:detail",
        header: { title: "name", status: "state", statusTones: { planned: tone as never } },
        layout: { sections: [{ title: "s", fields: ["name"] }] },
      });
    }),
  ];
  return () => validateBootRaw(withBootValidatorFixture(features));
}

describe("projectionDetail header.statusTones", () => {
  test("violet is a valid tone next to the select option tones", () => {
    expect(bootWithTone("violet")).not.toThrow();
    expect(bootWithTone("accent")).not.toThrow();
  });

  test("an unknown tone names violet among the allowed ones", () => {
    expect(bootWithTone("error")).toThrow(/is "error".*violet/);
  });
});
