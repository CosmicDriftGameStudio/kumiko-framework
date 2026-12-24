import { describe, expect, test } from "bun:test";
import type { FeatureSchema } from "@cosmicdrift/kumiko-framework/ui-types";
import { createStubNav } from "../../testing.ts";
import type { NavTarget } from "../nav.tsx";
import {
  navigateAfterDrawerSubmit,
  navigateToRedirectTarget,
  resolveRedirectTarget,
  returnToWinsOverRedirect,
} from "../redirect-navigation.ts";

const schema: FeatureSchema = {
  featureName: "inbox",
  entities: {},
  screens: [
    { id: "cockpit", type: "custom", renderer: { react: "stub" } },
    {
      id: "thread-detail",
      type: "projectionDetail",
      query: "inbox:query:thread:detail",
      layout: { sections: [{ title: "s", fields: ["subject"] }] },
    },
  ],
};
type Redirect = Parameters<typeof resolveRedirectTarget>[0];
const withThread = { cmd: "threadId" };

describe("resolveRedirectTarget", () => {
  const cockpit = { screenId: "cockpit", entityId: undefined, tab: undefined, searchParams: {} };
  test.each<[string, Redirect, object, object]>([
    ["a string redirect", "cockpit", { id: "x" }, cockpit],
    ["a custom screen without idFrom stays id-less", { screen: "cockpit" }, { id: "x" }, cockpit],
    [
      "a custom screen with idFrom carries the payload id",
      { screen: "cockpit", idFrom: "draftId" },
      { draftId: "d-1" },
      { ...cockpit, entityId: "d-1" },
    ],
    [
      "search params read the payload; missing and non-string values are left out",
      { screen: "cockpit", searchParams: { ...withThread, n: "count", gone: "absent" } },
      { threadId: "t-1", count: 3 },
      { ...cockpit, searchParams: { cmd: "t-1" } },
    ],
    [
      "a record keeps its id next to the search params",
      { screen: "thread-detail", idFrom: "threadId", searchParams: withThread },
      { threadId: "t-1" },
      { ...cockpit, screenId: "thread-detail", entityId: "t-1", searchParams: { cmd: "t-1" } },
    ],
  ])("%s", (_name, redirect, payload, target) => {
    expect<unknown>(resolveRedirectTarget(redirect, payload, schema, [])).toEqual(target);
  });
});

describe("returnToWinsOverRedirect", () => {
  test.each<[string, Redirect, boolean]>([
    ["wins over a plain redirect", { screen: "cockpit" }, true],
    ["loses to a redirect with idFrom", { screen: "cockpit", idFrom: "draftId" }, false],
    ["wins over search params alone", { screen: "cockpit", searchParams: withThread }, true],
    ["loses to a handOff", { screen: "cockpit", searchParams: withThread, handOff: true }, false],
  ])("%s", (_name, redirect, wins) => {
    expect(returnToWinsOverRedirect({ screenId: "origin" }, redirect, schema, [])).toBe(wins);
  });
});

test("navigateToRedirectTarget passes search params and tab together", () => {
  const calls: unknown[][] = [];
  const nav = createStubNav({ navigate: (...args) => void calls.push(args) });
  navigateToRedirectTarget(nav, {
    screenId: "cockpit",
    entityId: undefined,
    tab: "history",
    searchParams: { cmd: "t-1" },
  });
  expect(calls).toEqual([
    [{ screenId: "cockpit" }, { searchParams: { cmd: "t-1", tab: "history" } }],
  ]);
});

describe("navigateAfterDrawerSubmit", () => {
  const toThread = { screen: "thread-detail", idFrom: "id" };
  const onlyWithReply = { ...toThread, onlyWith: "replyId" };
  const thread1 = { screenId: "thread-detail", entityId: "thread-1" };
  test.each<[string, string, typeof toThread, object, NavTarget[]]>([
    ["stays on the open record", "thread-1", toThread, {}, []],
    ["goes to another record of the same screen", "thread-2", toThread, {}, [thread1]],
    ["onlyWith without its payload field stays", "thread-2", onlyWithReply, {}, []],
    ["onlyWith with its field goes", "thread-2", onlyWithReply, { replyId: "r-1" }, [thread1]],
  ])("%s", (_name, openRecord, redirect, result, targets) => {
    const navigated: NavTarget[] = [];
    navigateAfterDrawerSubmit({
      nav: createStubNav({
        route: { screenId: "thread-detail", entityId: openRecord },
        navigate: (target) => void navigated.push(target),
      }),
      schema,
      appFeatures: [schema],
      redirect,
      resultData: { id: "thread-1", ...result },
    });
    expect(navigated).toEqual(targets);
  });
});
