import { describe, expect, test } from "bun:test";
import { booting } from "../../__tests__/boot-fixtures.ts";
import { type Loose, registerQueries, screenFrom } from "./_screen-fixtures.ts";

const query = "plan:query:seasons";
const missing = "plan:query:missing";
const lane = { id: "seasons", label: "Seasons", query };
const timeline = (rest: Loose) =>
  booting("plan", (r) => {
    registerQueries(r, "seasons");
    r.screen(screenFrom({ id: "schedule", type: "timeline", lanes: [lane], ...rest }));
  });

const de = { value: "de", label: "DE" };
const filter = (options: Loose[], payloadKey = "market") =>
  timeline({ filter: { payloadKey, label: "m", options } });
const statGroup = (...stats: Loose[]) =>
  timeline({ panels: [{ kind: "stat-group", id: "kpis", stats }] });
const gaps = { kind: "stat", id: "gaps", label: "Gaps", query, valueField: "count" };
const go = { kind: "clientAction", id: "go", icon: "check", label: "Go", action: "plan:go" };
const action = (rest: Loose) => timeline({ actions: [{ id: "go", label: "Go", ...rest }] });

describe("timeline screen", () => {
  test.each<[string, () => void]>([
    ["a lane with a registered query", timeline({})],
    ["a filter with distinct values", filter([de, { value: "at", label: "AT" }])],
    ["a panel with a registered query", statGroup(gaps)],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [/\(timeline\) has an empty lanes list/, timeline({ lanes: [] })],
    [/lane id "seasons" is empty or used twice/, timeline({ lanes: [lane, lane] })],
    [
      /lane "seasons" query "plan:query:missing" is not a registered query-handler/,
      timeline({ lanes: [{ ...lane, query: missing }] }),
    ],
    [/filter needs a non-empty payloadKey and at least one option/, filter([])],
    // An empty value would collide with the "All" chip.
    [
      /\(timeline\) filter option "None" has an empty value/,
      filter([de, { value: "", label: "None" }]),
    ],
    [
      /filter option "Germany" has the duplicate value "de"/,
      filter([de, { ...de, label: "Germany" }]),
    ],
    [/reserved for the visible window/, filter([de], "from")],
    [/reserved for the visible window/, filter([de], "to")],
    // Shared with the dashboard, but the message names the timeline.
    [/Screen "schedule" \(timeline\) stat-group "kpis" has an empty stats list/, statGroup()],
    [
      /\(timeline\) stat-group "kpis" child "gaps".*plan:query:missing/,
      statGroup({ ...gaps, query: missing }),
    ],
    [
      /actionsRecordQuery.*plan:query:missing/,
      timeline({ actions: [go], actionsRecordQuery: missing }),
    ],
    [/actionsRecordQuery without actions/, timeline({ actionsRecordQuery: query })],
    [/nowhere/, action({ kind: "navigate", icon: false, screen: "plan:screen:nowhere" })],
    [
      /no drawer host/,
      action({ kind: "drawer", icon: "calendar", screen: "plan:screen:schedule" }),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});
