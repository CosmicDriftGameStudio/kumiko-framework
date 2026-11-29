import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

// Akten-Layout: projectionDetail `layout.mode: "tabs"` + `header`/`metrics`.
describe("validateBoot — projectionDetail tabs (fw record-layout)", () => {
  test("mode: tabs with only one section throws", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: {
          mode: "tabs",
          sections: [{ id: "overview", title: "Overview", fields: ["description"] }],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/tabs need at least 2 sections/);
  });

  test("tabs section without a title throws", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/sections\[0\] has no title/);
  });

  test("tabs section without an id throws", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: {
          mode: "tabs",
          sections: [
            { title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/sections\[0\] \("Overview"\) has no id/);
  });

  test("tabs section id that is not kebab-case throws", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: {
          mode: "tabs",
          sections: [
            { id: "Overview", title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/must be kebab-case/);
  });

  test("duplicate tab ids throw", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
            { id: "overview", title: "Again", fields: ["notes"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/duplicate tab id "overview"/);
  });

  // entityEdit joined projectionDetail as a tabs host. It renders
  // every tab mounted and validates across all of them on submit, so a
  // required field on an unopened tab surfaces instead of blocking silently.
  test("mode: tabs on entityEdit boots", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(
        createEntity({
          name: "rent",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({
        id: "rent-edit",
        type: "entityEdit",
        entity: "rent",
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", columns: 1, fields: ["name"] },
            { id: "history", title: "History", columns: 1, fields: ["name"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("mode: tabs on entityEdit enforces the same per-tab id as projectionDetail", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(
        createEntity({
          name: "rent",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({
        id: "rent-edit",
        type: "entityEdit",
        entity: "rent",
        layout: {
          mode: "tabs",
          sections: [
            { title: "Overview", columns: 1, fields: ["name"] },
            { id: "history", title: "History", columns: 1, fields: ["name"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "rent-edit" \(entityEdit\).*sections\[0\] \("Overview"\) has no id/s,
    );
  });

  test("mode: tabs on entityEdit with a single section throws", () => {
    const feature = defineFeature("app", (r) => {
      r.entity(
        createEntity({
          name: "rent",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({
        id: "rent-edit",
        type: "entityEdit",
        entity: "rent",
        layout: {
          mode: "tabs",
          sections: [{ id: "overview", title: "Overview", columns: 1, fields: ["name"] }],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/tabs need at least 2 sections/);
  });

  // The other three edit-screen types have no jump-to-erroring-tab path, so a
  // required field on a hidden tab would still block their submit in silence.
  test("mode: tabs on actionForm still throws", () => {
    const feature = defineFeature("app", (r) => {
      r.writeHandler({
        name: "archive",
        schema: z.object({ reason: z.string() }),
        handler: async () => ({ isSuccess: true as const, data: {} }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "rent-action",
        type: "actionForm",
        handler: "app:write:archive",
        fields: { reason: { type: "text" } } as never,
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", columns: 1, fields: ["reason"] },
            { id: "history", title: "History", columns: 1, fields: ["reason"] },
          ] as never,
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "rent-action" \(actionForm\) sets mode: "tabs" — tabs are only supported on projectionDetail and entityEdit/,
    );
  });

  test("metric with its own label needs no fieldLabels entry", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "rent:detail",
        schema: z.object({}),
        handler: async () => ({ description: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: { sections: [{ title: "s", fields: ["description"] }] },
        metrics: [{ field: "balance", label: "rent.balance" }],
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("metric with an empty label throws — no fallback to the raw column name", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: { sections: [{ title: "s", fields: ["description"] }] },
        metrics: [{ field: "balance", label: "" }],
      });
    });
    expect(() => validateBoot([feature])).toThrow(/metric "balance" has no "label"/);
  });

  test("metric navigate.tab with no screen/entity — unknown section id throws", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        metrics: [{ field: "balance", label: "rent.balance", navigate: { tab: "unknown" } }],
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /navigates to tab "unknown", which is not a section id on this screen/,
    );
  });

  test("metric navigate.tab with no screen/entity — a known section id boots cleanly", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "rent:detail",
        schema: z.object({}),
        handler: async () => ({ description: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        metrics: [{ field: "balance", label: "rent.balance", navigate: { tab: "history" } }],
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("valid tabs + header + metrics declaration boots cleanly", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler({
        name: "rent:detail",
        schema: z.object({}),
        handler: async () => ({ description: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        header: { title: "name", subtitle: "address", status: "state" },
        metrics: [
          { field: "balance", label: "rent.balance" },
          { field: "overdueDays", label: "rent.overdueDays" },
        ],
        fieldLabels: { balance: "rent.balance" },
        layout: {
          mode: "tabs",
          sections: [
            { id: "overview", title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});

describe("header action showOnTabs", () => {
  function screenWith(showOnTabs: readonly string[], mode: "tabs" | undefined = "tabs") {
    return defineFeature("app", (r) => {
      r.queryHandler({
        name: "rent:detail",
        schema: z.object({}),
        handler: async () => ({ description: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.writeHandler({
        name: "archive",
        schema: z.object({}),
        handler: async () => ({ isSuccess: true as const, data: null }),
        access: { roles: ["Admin"] },
      });
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        actions: [
          {
            id: "archive",
            label: "rent.archive",
            handler: "app:write:archive",
            showOnTabs,
          },
        ],
        layout: {
          ...(mode !== undefined && { mode }),
          sections: [
            { id: "overview", title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
  }

  test("known tab ids boot cleanly", () => {
    expect(() => validateBoot([screenWith(["history"])])).not.toThrow();
  });

  test("an unknown tab id fails boot", () => {
    expect(() => validateBoot([screenWith(["nope"])])).toThrow(
      /showOnTabs \["nope"\], but "nope" is not a section id on this screen/,
    );
  });

  test("an empty list fails boot", () => {
    expect(() => validateBoot([screenWith([])])).toThrow(/at least one/);
  });
});

describe("metric and summary showOnTabs", () => {
  function screenWith(
    extra: { readonly metric?: readonly string[]; readonly summary?: readonly string[] },
    mode: "tabs" | "none" = "tabs",
  ) {
    return defineFeature("app", (r) => {
      r.queryHandler({
        name: "rent:detail",
        schema: z.object({}),
        handler: async () => ({ description: "x" }),
        access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
      });
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        metrics: [
          {
            field: "balance",
            label: "rent.balance",
            ...(extra.metric !== undefined && { showOnTabs: extra.metric }),
          },
        ],
        fieldLabels: { balance: "rent.balance" },
        summary: {
          field: "line",
          ...(extra.summary !== undefined && { showOnTabs: extra.summary }),
        },
        layout: {
          ...(mode !== "none" && { mode }),
          sections: [
            { id: "overview", title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
  }

  test("known tab ids boot cleanly", () => {
    expect(() =>
      validateBoot([screenWith({ metric: ["history"], summary: ["overview"] })]),
    ).not.toThrow();
  });

  test("an unknown metric tab id fails boot", () => {
    expect(() => validateBoot([screenWith({ metric: ["nope"] })])).toThrow(
      /metric "balance" sets showOnTabs \["nope"\], but "nope" is not a section id/,
    );
  });

  test("an unknown summary tab id fails boot", () => {
    expect(() => validateBoot([screenWith({ summary: ["nope"] })])).toThrow(
      /summary sets showOnTabs \["nope"\], but "nope" is not a section id/,
    );
  });

  test("showOnTabs without tabs mode fails boot", () => {
    expect(() => validateBoot([screenWith({ metric: ["history"] }, "none")])).toThrow(
      /needs layout.mode "tabs"/,
    );
  });
});

describe("initialTab and footerHint", () => {
  function screenWith(extra: Record<string, unknown>, mode: "tabs" | "single" = "tabs") {
    return defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        ...extra,
        layout: {
          mode,
          sections: [
            { id: "overview", title: "Overview", fields: ["description"] },
            { id: "history", title: "History", fields: ["notes"] },
          ],
        },
      });
    });
  }
  const rule = (tab: string) => ({ when: { field: "state", eq: "open" }, tab });

  test("rules naming an existing tab boot cleanly", () => {
    expect(() => validateBoot([screenWith({ initialTab: [rule("history")] })])).not.toThrow();
  });

  test("an unknown tab id fails boot", () => {
    expect(() => validateBoot([screenWith({ initialTab: [rule("nope")] })])).toThrow(
      /initialTab names tab "nope"/,
    );
  });

  test("initialTab without tabs mode fails boot", () => {
    expect(() => validateBoot([screenWith({ initialTab: [rule("history")] }, "single")])).toThrow(
      /initialTab without layout.mode "tabs"/,
    );
  });

  test("footerHint without footerActions fails boot", () => {
    expect(() => validateBoot([screenWith({ footerHint: "rent.hint" })])).toThrow(
      /footerHint without footerActions/,
    );
  });
});
