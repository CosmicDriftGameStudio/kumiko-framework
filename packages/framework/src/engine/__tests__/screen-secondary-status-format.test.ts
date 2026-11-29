import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

describe("projectionDetail header.secondaryStatusFormat", () => {
  test("validateBoot rejects header.secondaryStatusFormat without header.secondaryStatus", () => {
    const features = [
      defineFeature("app", (r) => {
        registerStubQueryHandler(r, "foo:detail");
        r.screen({
          id: "x",
          type: "projectionDetail",
          query: "app:query:foo:detail",
          header: {
            title: "name",
            status: "name",
            secondaryStatusFormat: { format: "enumOption", keyPrefix: "app.stage." },
          },
          layout: { sections: [{ title: "s", fields: ["name"] }] },
        });
      }),
    ];
    expect(() => validateBoot(features)).toThrow(
      /header\.secondaryStatusFormat without header\.secondaryStatus/,
    );
  });
});
