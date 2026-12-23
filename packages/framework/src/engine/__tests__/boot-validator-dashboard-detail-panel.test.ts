import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import type { DashboardScreenDefinition } from "../types/screen.ts";
import { stubQuery } from "./boot-fixtures.ts";

const OPEN_ACCESS = { openToAll: { reason: "test handler callable by any signed-in test user" } };

function featureEmbeddingDetail(
  dashboard: Pick<DashboardScreenDefinition, "record">,
  panel: { readonly screen: string; readonly fallback?: string },
) {
  return defineFeature("demo", (r) => {
    r.queryHandler(
      stubQuery("site:detail", {
        schema: z.object({ id: z.string() }),
        access: OPEN_ACCESS,
        result: { name: "Main" },
      }),
    );
    r.queryHandler(stubQuery("site:status", { access: OPEN_ACCESS, result: { enabled: true } }));
    for (const id of ["site-detail", "site-hint"]) {
      r.screen({
        id,
        type: "projectionDetail",
        query: "demo:query:site:detail",
        layout: { sections: [{ title: "demo:site:title", fields: ["name"] }] },
      } as never);
    }
    r.screen({
      id: "overview",
      type: "dashboard",
      panels: [
        {
          kind: "screen",
          id: "site",
          screen: panel.screen,
          ...(panel.fallback !== undefined && {
            visibleWhen: { query: "demo:query:site:status", field: "enabled", eq: true },
            fallback: panel.fallback,
          }),
        },
      ],
      ...dashboard,
    });
    r.translations({
      keys: {
        "screen:site-detail.title": { de: "Standort", en: "Site" },
        "screen:site-hint.title": { de: "Hinweis", en: "Hint" },
        "screen:overview.title": { de: "Übersicht", en: "Overview" },
        "demo:site:title": { de: "Standort", en: "Site" },
        "demo:entity:__projection-detail__:field:name": { de: "Name", en: "Name" },
      },
    });
  });
}

describe("validateBoot — projectionDetail embedded in a dashboard panel", () => {
  test.each<[string, { screen: string; fallback?: string }]>([
    ["panel", { screen: "site-detail" }],
    ["fallback", { screen: "site-detail", fallback: "site-hint" }],
  ])("accepts a projectionDetail %s on a dashboard with a record binding", (_case, panel) => {
    const feature = featureEmbeddingDetail({ record: { param: "id" } }, panel);
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("rejects a projectionDetail panel on a dashboard without a record binding", () => {
    const feature = featureEmbeddingDetail({}, { screen: "site-detail" });
    expect(() => validateBoot([feature])).toThrow(
      /embeds "demo:screen:site-detail", a projectionDetail, but the host dashboard has no record binding/,
    );
  });
});
