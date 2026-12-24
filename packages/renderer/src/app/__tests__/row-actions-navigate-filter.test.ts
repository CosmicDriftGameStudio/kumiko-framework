// What a navigate action puts into the URL of its target: a list filter, a tab, prefilled values
// and the way back. All of it lands in one update of the query string.

import { describe, expect, test } from "bun:test";
import type { RowActionNavigate } from "@cosmicdrift/kumiko-framework/ui-types";
import { createStubNav } from "../../testing.ts";
import type { NavTarget } from "../nav.tsx";
import { buildRecordActions } from "../record-actions.ts";
import { RETURN_TO_PARAM } from "../return-to.tsx";
import { navigateActionSearchParams, runProjectionRowNavigate } from "../row-actions.ts";
import { buildProjectionToolbarActions } from "../toolbar-actions.ts";

const translate = (key: string) => key;
const toLog = {
  kind: "navigate",
  id: "log",
  label: "actions.log",
  screen: "audit:screen:log-list",
} as const;

type Extras = Pick<RowActionNavigate, "filter" | "tab">;
test.each<[string, Extras, object, Record<string, string> | undefined]>([
  [
    "a fixed value",
    { filter: { field: "status", value: "failed" } },
    {},
    { "log-list.f.status": "failed" },
  ],
  [
    "a value of the row",
    { filter: { field: "orderId", valueField: "id" } },
    { id: "o-1" },
    { "log-list.f.orderId": "o-1" },
  ],
  [
    "no filter for an empty value",
    { filter: { field: "a", valueField: "id" } },
    { id: null },
    undefined,
  ],
  [
    "a filter next to a tab",
    { tab: "t", filter: { field: "a", value: "b" } },
    {},
    { "log-list.f.a": "b", tab: "t" },
  ],
  [
    "a chip text of the row",
    { filter: { field: "tokenId", valueField: "id", labelField: "name" } },
    { id: "t-1", name: "Growth team" },
    { "log-list.f.tokenId": "t-1", "log-list.fl.tokenId": "Growth team" },
  ],
  [
    "a fixed chip text",
    { filter: { field: "tokenId", value: "t-1", label: "All of it" } },
    {},
    { "log-list.f.tokenId": "t-1", "log-list.fl.tokenId": "All of it" },
  ],
  [
    "no chip text when the row has none",
    { filter: { field: "tokenId", valueField: "id", labelField: "name" } },
    { id: "t-1" },
    { "log-list.f.tokenId": "t-1" },
  ],
])("the target list opens with %s", (_what, action, row, params) => {
  expect(navigateActionSearchParams({ ...toLog, ...action }, { ...row })).toEqual(params);
});

describe("one navigation", () => {
  const host = { screenId: "vehicle-list" };
  const record = { id: "abc", name: "Vehicle A" };
  const row = { id: "abc", values: record };
  const toScreen: RowActionNavigate = {
    kind: "navigate",
    id: "channels",
    label: "actions.channels",
    screen: "vehicle-detail",
    entityId: "id",
  };
  const toEntity: RowActionNavigate = {
    kind: "navigate",
    id: "channels",
    label: "actions.channels",
    entity: "vehicle",
    entityId: "id",
    tab: "channels",
  };

  /** Runs one navigation; entities resolve to their own detail path, away from the host. */
  function recordVisit(run: (nav: ReturnType<typeof createStubNav>) => unknown) {
    const targets: NavTarget[] = [];
    const params: object[] = [];
    run(
      createStubNav({
        navigate: (target) => targets.push(target),
        hrefFor: (target) =>
          "screenId" in target ? `/${target.screenId}` : `/vehicle-detail/${target.id}`,
        setSearchParams: (updates) => params.push(updates),
      }),
    );
    return { targets, params };
  }
  const pressOnRecord = (action: RowActionNavigate, returnHost: typeof host | undefined) =>
    recordVisit((nav) =>
      buildRecordActions({
        actions: [action],
        record,
        translate,
        nav,
        host: returnHost,
        dispatcher: undefined,
        openDrawer: () => {},
        onWriteSuccess: async () => {},
      })?.[0]?.onPress(),
    );

  const toDetail = { screenId: "vehicle-detail", entityId: "abc" };
  const toVehicle = { entity: "vehicle", id: "abc" };
  const back = { [RETURN_TO_PARAM]: "vehicle-list" };
  const pick = { pick: ["name"] };
  test.each<[string, RowActionNavigate, typeof host | undefined, object, object]>([
    [
      "to a screen carries tab, values and the way back",
      { ...toScreen, tab: "channels", params: pick },
      host,
      toDetail,
      { tab: "channels", name: "Vehicle A", ...back },
    ],
    [
      "to a screen without a tab names none",
      { ...toScreen, params: pick },
      host,
      toDetail,
      { name: "Vehicle A", ...back },
    ],
    ["to an entity carries the tab", toEntity, undefined, toVehicle, { tab: "channels" }],
    ["to an entity carries the way back", toEntity, host, toVehicle, { tab: "channels", ...back }],
  ])("of a record %s", (_what, action, returnHost, target, params) => {
    const visit = pressOnRecord(action, returnHost);
    expect<unknown>(visit).toEqual({ targets: [target], params: [params] });
  });

  test("of a row to an entity carries tab and the way back", () => {
    const visit = recordVisit((nav) => runProjectionRowNavigate(nav, toEntity, row, host));
    expect<unknown>(visit).toEqual({
      targets: [toVehicle],
      params: [{ tab: "channels", ...back }],
    });
  });

  test("of a row to a screen of another feature uses its qualified id", () => {
    const { targets } = recordVisit((nav) => runProjectionRowNavigate(nav, toLog, row, undefined));
    expect(targets).toEqual([{ screenId: "audit:screen:log-list" }]);
  });

  test.each([
    ["carries the tab", { host: undefined }, { tab: "channels" }],
    [
      "carries prefill, tab and the way back",
      { host, navigatePrefill: { vehicleId: "abc" } },
      { tab: "channels", vehicleId: "abc", ...back },
    ],
  ])("of a toolbar %s", (_what, options, params) => {
    const action = { ...toLog, screen: "vehicle-detail", tab: "channels" };
    const visit = recordVisit((nav) =>
      buildProjectionToolbarActions({
        toolbarActions: [action],
        translate,
        dispatcher: undefined,
        nav,
        refetch: async () => {},
        ...options,
      })?.[0]?.onTrigger(),
    );
    expect<unknown>(visit).toEqual({ targets: [{ screenId: "vehicle-detail" }], params: [params] });
  });
});
