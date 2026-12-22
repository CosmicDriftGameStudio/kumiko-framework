import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { validateBoot } from "./boot-fixtures.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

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
