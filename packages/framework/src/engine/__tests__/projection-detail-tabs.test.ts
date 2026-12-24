import { describe, expect, test } from "bun:test";
import type { EditSectionSpec, ProjectionDetailScreenDefinition } from "../types/screen.ts";
import {
  booting,
  editScreen,
  projectionDetail,
  stubQuery,
  stubWrite,
  textEntity,
} from "./boot-fixtures.ts";

type Rest = Partial<ProjectionDetailScreenDefinition>;

const OVERVIEW = { id: "overview", title: "Overview", columns: 1, fields: ["name"] };
const HISTORY = { id: "history", title: "History", columns: 1, fields: ["notes"] };
const BALANCE = { field: "balance", label: "rent.balance" };
const ARCHIVE = { id: "archive", label: "rent.archive", handler: "app:write:archive" };

const single: Rest = { layout: { sections: [OVERVIEW, HISTORY] } };
const tabs = (...sections: EditSectionSpec[]): Rest => ({ layout: { mode: "tabs", sections } });
const initialTab = (tab: string): Rest => ({
  initialTab: [{ when: { field: "state", eq: "open" }, tab }],
});

const bootingDetail = (rest: Rest) =>
  booting("app", (r) => {
    r.queryHandler(stubQuery("rent:detail", { result: {} }));
    r.writeHandler(stubWrite("archive"));
    r.screen(
      projectionDetail("rent-detail", "app:query:rent:detail", [], {
        ...tabs(OVERVIEW, HISTORY),
        ...rest,
      }),
    );
  });

describe("projectionDetail with layout.mode tabs", () => {
  test.each<[string, Rest, RegExp]>([
    ["a single section", tabs(OVERVIEW), /tabs need at least 2 sections/],
    [
      "a section without title",
      tabs({ id: "overview", fields: ["name"] }, HISTORY),
      /sections\[0\] has no title/,
    ],
    [
      "a section without id",
      tabs({ title: "Overview", fields: ["name"] }, HISTORY),
      /sections\[0\] \("Overview"\) has no id/,
    ],
    [
      "a section id that is not kebab-case",
      tabs({ ...OVERVIEW, id: "Overview" }, HISTORY),
      /must be kebab-case/,
    ],
    [
      "a duplicate tab id",
      tabs(OVERVIEW, HISTORY, { ...HISTORY, id: "overview" }),
      /duplicate tab id "overview"/,
    ],
    // No fallback to the raw column name.
    [
      "an empty metric label",
      { ...single, metrics: [{ field: "balance", label: "" }] },
      /metric "balance" has no "label"/,
    ],
    [
      "a metric navigating to an unknown tab of this screen",
      { metrics: [{ ...BALANCE, navigate: { tab: "unknown" } }] },
      /navigates to tab "unknown", which is not a section id on this screen/,
    ],
    [
      "an action shown on an unknown tab",
      { actions: [{ ...ARCHIVE, showOnTabs: ["nope"] }] },
      /showOnTabs \["nope"\], but "nope" is not a section id on this screen/,
    ],
    ["an action shown on no tab", { actions: [{ ...ARCHIVE, showOnTabs: [] }] }, /at least one/],
    [
      "a metric shown on an unknown tab",
      { metrics: [{ ...BALANCE, showOnTabs: ["nope"] }] },
      /metric "balance" sets showOnTabs \["nope"\], but "nope" is not a section id/,
    ],
    [
      "a summary shown on an unknown tab",
      { summary: { field: "line", showOnTabs: ["nope"] } },
      /summary sets showOnTabs \["nope"\], but "nope" is not a section id/,
    ],
    [
      "showOnTabs without tabs mode",
      { ...single, metrics: [{ ...BALANCE, showOnTabs: ["history"] }] },
      /needs layout.mode "tabs"/,
    ],
    ["an unknown initialTab", initialTab("nope"), /initialTab names tab "nope"/],
    [
      "initialTab without tabs mode",
      { ...single, ...initialTab("history") },
      /initialTab without layout.mode "tabs"/,
    ],
    [
      "footerHint without footerActions",
      { footerHint: "rent.hint" },
      /footerHint without footerActions/,
    ],
  ])("%s fails the boot", (_case, rest, message) => {
    expect(bootingDetail(rest)).toThrow(message);
  });

  test.each<[string, Rest]>([
    [
      "header, metrics and field labels",
      {
        header: { title: "name", subtitle: "address", status: "state" },
        metrics: [BALANCE, { field: "overdueDays", label: "rent.overdueDays" }],
        fieldLabels: { balance: "rent.balance" },
      },
    ],
    ["a labelled metric without fieldLabels entry", { ...single, metrics: [BALANCE] }],
    ["a metric to a tab", { metrics: [{ ...BALANCE, navigate: { tab: "history" } }] }],
    ["an action on a known tab", { actions: [{ ...ARCHIVE, showOnTabs: ["history"] }] }],
    [
      "metric and summary on known tabs",
      {
        metrics: [{ ...BALANCE, showOnTabs: ["history"] }],
        summary: { field: "line", showOnTabs: ["overview"] },
      },
    ],
    ["a known initialTab", initialTab("history")],
  ])("%s boots", (_case, rest) => {
    expect(bootingDetail(rest)).not.toThrow();
  });
});

// entityEdit renders every tab mounted and validates all of them on submit, so a required
// field on an unopened tab surfaces. The other edit screens have no jump to the erroring tab.
describe("layout.mode tabs on edit screens", () => {
  const history = { ...HISTORY, fields: ["name"] };
  const bootingEdit = (...sections: EditSectionSpec[]) =>
    booting("app", (r) => {
      r.entity(textEntity("rent", ["name"]));
      r.screen(editScreen("rent-edit", "rent", [], { layout: { mode: "tabs", sections } }));
    });

  test("entityEdit follows the same rules as projectionDetail", () => {
    expect(bootingEdit(OVERVIEW, history)).not.toThrow();
    expect(bootingEdit(OVERVIEW)).toThrow(/tabs need at least 2 sections/);
    expect(bootingEdit({ title: "Overview", columns: 1, fields: ["name"] }, history)).toThrow(
      /Screen "rent-edit" \(entityEdit\).*sections\[0\] \("Overview"\) has no id/s,
    );
  });

  test("actionForm rejects tabs", () => {
    const boot = booting("app", (r) => {
      r.writeHandler(stubWrite("archive"));
      r.screen({
        id: "rent-action",
        type: "actionForm",
        handler: "app:write:archive",
        fields: { name: { type: "text" } },
        layout: { mode: "tabs", sections: [OVERVIEW, history] },
      });
    });
    expect(boot).toThrow(
      /Screen "rent-action" \(actionForm\) sets mode: "tabs" — tabs are only supported on projectionDetail and entityEdit/,
    );
  });
});
