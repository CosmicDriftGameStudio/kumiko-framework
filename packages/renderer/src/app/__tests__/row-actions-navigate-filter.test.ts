import { describe, expect, test } from "bun:test";
import type { RowActionNavigate } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ListRowViewModel } from "../../headless/index.ts";
import type { NavApi } from "../nav.tsx";
import { navigateActionSearchParams, runProjectionRowNavigate } from "../row-actions.ts";

const base: RowActionNavigate = {
  kind: "navigate",
  id: "log",
  label: "actions.log",
  screen: "audit:screen:log-list",
};

describe("navigate action filter", () => {
  test("a fixed value becomes the facet param of the target screen", () => {
    const action = { ...base, filter: { field: "status", value: "failed" } };
    expect(navigateActionSearchParams(action, {})).toEqual({ "log-list.f.status": "failed" });
  });

  test("a value read from the row", () => {
    const action = { ...base, filter: { field: "orderId", valueField: "id" } };
    expect(navigateActionSearchParams(action, { id: "o-1" })).toEqual({
      "log-list.f.orderId": "o-1",
    });
  });

  test("an empty row value sets no filter, and params and tab are kept next to it", () => {
    const empty = { ...base, filter: { field: "orderId", valueField: "id" } };
    expect(navigateActionSearchParams(empty, { id: null })).toBeUndefined();
    const withTab = { ...base, tab: "t", filter: { field: "a", value: "b" } };
    expect(navigateActionSearchParams(withTab, {})).toEqual({ "log-list.f.a": "b", tab: "t" });
  });
});

describe("navigate action filter, label and other-feature target", () => {
  const toLog: RowActionNavigate = {
    kind: "navigate",
    id: "log",
    label: "actions.log",
    screen: "audit:screen:log-list",
    filter: { field: "tokenId", valueField: "id", labelField: "name" },
  };

  test("the chip text comes from a row field", () => {
    expect(navigateActionSearchParams(toLog, { id: "t-1", name: "n8n Wachstumsteam" })).toEqual({
      "log-list.f.tokenId": "t-1",
      "log-list.fl.tokenId": "n8n Wachstumsteam",
    });
  });

  test("a fixed label is used, and no label means the chip shows the value", () => {
    const fixed = { ...toLog, filter: { field: "tokenId", value: "t-1", label: "All of it" } };
    expect(navigateActionSearchParams(fixed, {})).toEqual({
      "log-list.f.tokenId": "t-1",
      "log-list.fl.tokenId": "All of it",
    });
    expect(navigateActionSearchParams(toLog, { id: "t-1" })).toEqual({
      "log-list.f.tokenId": "t-1",
    });
  });

  test("a screen of another feature is opened by its qualified id", () => {
    const targets: unknown[] = [];
    const nav: NavApi = {
      route: undefined,
      navigate: (target) => targets.push(target),
      replace: () => {},
      hrefFor: () => "",
      searchParams: {},
      setSearchParams: () => {},
    };
    runProjectionRowNavigate(
      nav,
      toLog,
      { id: "t-1", values: { id: "t-1", name: "n8n" } } as unknown as ListRowViewModel,
      undefined,
    );
    expect(targets).toEqual([{ screenId: "audit:screen:log-list" }]);
  });
});
