import { describe, expect, test } from "bun:test";
import { defineFeature } from "../define-feature.ts";
import { editScreen, stubQuery, textEntity, validateBoot } from "./boot-fixtures.ts";

// `singleton: true` marks a projectionDetail screen whose query
// determines the shown row from the caller's context (session), not a row
// id in the path — a self-service screen like "my profile". idParam names
// the query-payload key for a path row id, which a singleton screen never
// sends; detailFor drives the auto-generated "Edit" action's navigation via
// that same path id. Both combinations are rejected at boot
// instead of silently winning (idParam ignored / edit button opening a
// blank create form).
describe("validateBoot — projectionDetail singleton", () => {
  test("singleton + idParam throws", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("me", { result: { id: "u1" } }));
      r.screen({
        id: "profile",
        type: "projectionDetail",
        query: "app:query:me",
        singleton: true,
        idParam: "userId",
        layout: { sections: [{ title: "s", fields: ["id"] }] },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "profile" \(projectionDetail\) sets both singleton: true and idParam/,
    );
  });

  test("singleton + detailFor throws", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(textEntity("user", ["name"]));
      r.queryHandler(stubQuery("me", { result: { id: "u1" } }));
      r.screen({
        id: "profile",
        type: "projectionDetail",
        query: "app:query:me",
        singleton: true,
        detailFor: "user",
        layout: { sections: [{ title: "s", fields: ["id"] }] },
      });
      r.screen(editScreen("user-edit", "user", ["name"]));
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "profile" \(projectionDetail\) sets both singleton: true and detailFor/,
    );
  });

  test("singleton without idParam/detailFor boots cleanly", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("me", { result: { id: "u1" } }));
      r.screen({
        id: "profile",
        type: "projectionDetail",
        query: "app:query:me",
        singleton: true,
        layout: { sections: [{ title: "s", fields: ["id"] }] },
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});
