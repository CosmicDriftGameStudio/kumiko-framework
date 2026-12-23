import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import {
  editScreen,
  projectionDetail,
  stubQuery,
  stubWrite,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";

type Rest = NonNullable<Parameters<typeof projectionDetail>[3]>;
type Layout = NonNullable<Rest["layout"]>;

const OVERVIEW = { id: "overview", title: "Overview", fields: ["description"] };
const HISTORY = { id: "history", title: "History", fields: ["notes"] };
const TABS: Layout = { mode: "tabs", sections: [OVERVIEW, HISTORY] };
const tabs = (...sections: Extract<Layout, { sections: unknown }>["sections"]): Layout => ({
  mode: "tabs",
  sections,
});

const boot = (feature: ReturnType<typeof defineFeature>) => () => validateBoot([feature]);

function detail(rest: Rest, withArchive = false) {
  return defineFeature("app", (r) => {
    r.queryHandler(stubQuery("rent:detail", { result: { description: "x" } }));
    if (withArchive) {
      r.writeHandler(stubWrite("archive", { access: { roles: ["Admin"] }, data: null }));
    }
    r.screen(projectionDetail("rent-detail", "app:query:rent:detail", [], rest));
  });
}

type EditLayout = NonNullable<NonNullable<Parameters<typeof editScreen>[3]>["layout"]>;

const column = (id: string, title: string) => ({ id, title, columns: 1, fields: ["name"] });
const EDIT_HISTORY = column("history", "History");

function entityEdit(...sections: EditLayout["sections"]) {
  return defineFeature("app", (r) => {
    r.entity(textEntity("rent", ["name"]));
    r.screen(editScreen("rent-edit", "rent", [], { layout: { mode: "tabs", sections } }));
  });
}

// Akten-Layout: projectionDetail `layout.mode: "tabs"` + `header`/`metrics`.
describe("validateBoot — projectionDetail tabs (fw record-layout)", () => {
  test.each<[string, Layout, RegExp]>([
    ["mode: tabs with only one section", tabs(OVERVIEW), /tabs need at least 2 sections/],
    [
      "tabs section without a title",
      tabs({ id: "overview", fields: ["description"] }, HISTORY),
      /sections\[0\] has no title/,
    ],
    [
      "tabs section without an id",
      tabs({ title: "Overview", fields: ["description"] }, HISTORY),
      /sections\[0\] \("Overview"\) has no id/,
    ],
    [
      "tabs section id that is not kebab-case",
      tabs({ ...OVERVIEW, id: "Overview" }, HISTORY),
      /must be kebab-case/,
    ],
    [
      "duplicate tab ids",
      tabs(OVERVIEW, HISTORY, { id: "overview", title: "Again", fields: ["notes"] }),
      /duplicate tab id "overview"/,
    ],
  ])("%s throws", (_case, layout, message) => {
    expect(boot(detail({ layout }))).toThrow(message);
  });

  // entityEdit joined projectionDetail as a tabs host. It renders every tab mounted and validates
  // all of them on submit, so a required field on an unopened tab surfaces.
  test("mode: tabs on entityEdit boots", () => {
    expect(boot(entityEdit(column("overview", "Overview"), EDIT_HISTORY))).not.toThrow();
  });

  test("mode: tabs on entityEdit enforces the same per-tab id as projectionDetail", () => {
    const noId = { title: "Overview", columns: 1, fields: ["name"] };
    expect(boot(entityEdit(noId, EDIT_HISTORY))).toThrow(
      /Screen "rent-edit" \(entityEdit\).*sections\[0\] \("Overview"\) has no id/s,
    );
  });

  test("mode: tabs on entityEdit with a single section throws", () => {
    expect(boot(entityEdit(column("overview", "Overview")))).toThrow(
      /tabs need at least 2 sections/,
    );
  });

  // The other three edit-screen types have no jump-to-erroring-tab path, so a
  // required field on a hidden tab would still block their submit in silence.
  test("mode: tabs on actionForm still throws", () => {
    const reason = (id: string, title: string) => ({ id, title, columns: 1, fields: ["reason"] });
    const feature = defineFeature("app", (r) => {
      r.writeHandler(stubWrite("archive", { schema: z.object({ reason: z.string() }) }));
      r.screen({
        id: "rent-action",
        type: "actionForm",
        handler: "app:write:archive",
        fields: { reason: { type: "text" } } as never,
        layout: {
          mode: "tabs",
          sections: [reason("overview", "Overview"), reason("history", "History")] as never,
        },
      });
    });
    expect(boot(feature)).toThrow(
      /Screen "rent-action" \(actionForm\) sets mode: "tabs" — tabs are only supported on projectionDetail and entityEdit/,
    );
  });

  const PLAIN: Layout = { sections: [{ title: "s", fields: ["description"] }] };
  const balance = { field: "balance", label: "rent.balance" };

  test("metric with its own label needs no fieldLabels entry", () => {
    expect(boot(detail({ layout: PLAIN, metrics: [balance] }))).not.toThrow();
  });

  test("metric with an empty label throws — no fallback to the raw column name", () => {
    const metrics = [{ field: "balance", label: "" }];
    expect(boot(detail({ layout: PLAIN, metrics }))).toThrow(/metric "balance" has no "label"/);
  });

  test("metric navigate.tab with no screen/entity — unknown section id throws", () => {
    const metrics = [{ ...balance, navigate: { tab: "unknown" } }];
    expect(boot(detail({ metrics, layout: TABS }))).toThrow(
      /navigates to tab "unknown", which is not a section id on this screen/,
    );
  });

  test("metric navigate.tab with no screen/entity — a known section id boots cleanly", () => {
    const metrics = [{ ...balance, navigate: { tab: "history" } }];
    expect(boot(detail({ metrics, layout: TABS }))).not.toThrow();
  });

  test("valid tabs + header + metrics declaration boots cleanly", () => {
    const feature = detail({
      header: { title: "name", subtitle: "address", status: "state" },
      metrics: [balance, { field: "overdueDays", label: "rent.overdueDays" }],
      fieldLabels: { balance: "rent.balance" },
      layout: TABS,
    });
    expect(boot(feature)).not.toThrow();
  });
});

describe("header action showOnTabs", () => {
  const screenWith = (showOnTabs: readonly string[]) => {
    const action = { id: "archive", label: "rent.archive", handler: "app:write:archive" };
    return boot(detail({ actions: [{ ...action, showOnTabs }], layout: TABS }, true));
  };

  test("known tab ids boot cleanly", () => {
    expect(screenWith(["history"])).not.toThrow();
  });

  test("an unknown tab id fails boot", () => {
    expect(screenWith(["nope"])).toThrow(
      /showOnTabs \["nope"\], but "nope" is not a section id on this screen/,
    );
  });

  test("an empty list fails boot", () => {
    expect(screenWith([])).toThrow(/at least one/);
  });
});

describe("metric and summary showOnTabs", () => {
  function screenWith(
    extra: { readonly metric?: readonly string[]; readonly summary?: readonly string[] },
    layout: Layout = TABS,
  ) {
    const feature = detail({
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
      layout,
    });
    return boot(feature);
  }

  test("known tab ids boot cleanly", () => {
    expect(screenWith({ metric: ["history"], summary: ["overview"] })).not.toThrow();
  });

  test("an unknown metric tab id fails boot", () => {
    expect(screenWith({ metric: ["nope"] })).toThrow(
      /metric "balance" sets showOnTabs \["nope"\], but "nope" is not a section id/,
    );
  });

  test("an unknown summary tab id fails boot", () => {
    expect(screenWith({ summary: ["nope"] })).toThrow(
      /summary sets showOnTabs \["nope"\], but "nope" is not a section id/,
    );
  });

  test("showOnTabs without tabs mode fails boot", () => {
    const noTabs: Layout = { sections: [OVERVIEW, HISTORY] };
    expect(screenWith({ metric: ["history"] }, noTabs)).toThrow(/needs layout.mode "tabs"/);
  });
});

describe("initialTab and footerHint", () => {
  const screenWith = (rest: Rest, mode: "tabs" | "single" = "tabs") =>
    boot(detail({ ...rest, layout: { mode, sections: [OVERVIEW, HISTORY] } }));
  const rule = (tab: string) => ({ when: { field: "state", eq: "open" }, tab });

  test("rules naming an existing tab boot cleanly", () => {
    expect(screenWith({ initialTab: [rule("history")] })).not.toThrow();
  });

  test("an unknown tab id fails boot", () => {
    expect(screenWith({ initialTab: [rule("nope")] })).toThrow(/initialTab names tab "nope"/);
  });

  test("initialTab without tabs mode fails boot", () => {
    expect(screenWith({ initialTab: [rule("history")] }, "single")).toThrow(
      /initialTab without layout.mode "tabs"/,
    );
  });

  test("footerHint without footerActions fails boot", () => {
    expect(screenWith({ footerHint: "rent.hint" })).toThrow(/footerHint without footerActions/);
  });
});
