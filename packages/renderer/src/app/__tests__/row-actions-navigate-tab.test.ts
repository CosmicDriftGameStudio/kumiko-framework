import { describe, expect, test } from "bun:test";
import type {
  RelatedListToolbarAction,
  RowActionNavigate,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { createStubNav } from "../../testing.ts";
import type { NavApi, NavTarget } from "../nav.tsx";
import { buildRecordActions } from "../record-actions.ts";
import { RETURN_TO_PARAM, type ReturnHost } from "../return-to.tsx";
import { runProjectionRowNavigate } from "../row-actions.ts";
import { buildProjectionToolbarActions } from "../toolbar-actions.ts";

function recordingNav(hrefFor: (target: NavTarget) => string = () => ""): {
  readonly nav: NavApi;
  readonly navigateCalls: NavTarget[];
  readonly setSearchParamsCalls: ReadonlyArray<Readonly<Record<string, string | null>>>;
} {
  const navigateCalls: NavTarget[] = [];
  const setSearchParamsCalls: Array<Readonly<Record<string, string | null>>> = [];
  const nav = createStubNav({
    navigate: (target) => navigateCalls.push(target),
    hrefFor,
    setSearchParams: (updates) => setSearchParamsCalls.push(updates),
  });
  return { nav, navigateCalls, setSearchParamsCalls };
}

// hrefFor maps entity ObjectTargets to their detail screen, mirroring resolveTarget.
const hrefForVehicleDetail = (target: NavTarget): string =>
  "screenId" in target
    ? `/${[target.screenId, target.entityId].filter((s) => s !== undefined).join("/")}`
    : `/vehicle-detail/${target.id}`;

const host: ReturnHost = { screenId: "vehicle-list" };
const noOpenDrawer = (): void => {};
const noOnWriteSuccess = async (): Promise<void> => {};

const toVehicleDetail = {
  kind: "navigate",
  id: "view-channels",
  label: "app.actions.viewChannels",
  screen: "vehicle-detail",
  entityId: "id",
} as const;

const toVehicleEntity: RowActionNavigate = {
  kind: "navigate",
  id: "view-channels",
  label: "app.actions.viewChannels",
  entity: "vehicle",
  entityId: "id",
  tab: "channels",
};

const namedRecord = { id: "abc", name: "Vehicle A" };

function pressRecordAction(
  nav: NavApi,
  action: RowActionNavigate,
  record: Record<string, unknown>,
  returnHost: ReturnHost | undefined,
): void {
  const actions = buildRecordActions({
    actions: [action],
    record,
    translate: (key) => key,
    nav,
    host: returnHost,
    dispatcher: undefined,
    openDrawer: noOpenDrawer,
    onWriteSuccess: noOnWriteSuccess,
  });
  actions?.[0]?.onPress();
}

function triggerToolbarNavigate(
  nav: NavApi,
  id: string,
  screen: string,
  options: { navigatePrefill?: Record<string, string>; host: ReturnHost | undefined },
): void {
  const action: RelatedListToolbarAction = {
    kind: "navigate",
    id,
    label: "app.actions.open",
    screen,
    tab: "channels",
  };
  const actions = buildProjectionToolbarActions({
    toolbarActions: [action],
    translate: (key) => key,
    dispatcher: undefined,
    nav,
    refetch: async () => {},
    ...options,
  });
  actions?.[0]?.onTrigger();
}

describe("buildRecordActions — RowActionNavigate.tab", () => {
  test("screen-target: tab lands in the same setSearchParams call as returnTo", () => {
    const { nav, navigateCalls, setSearchParamsCalls } = recordingNav();
    const action: RowActionNavigate = {
      ...toVehicleDetail,
      tab: "channels",
      params: { pick: ["name"] },
    };

    pressRecordAction(nav, action, namedRecord, host);

    expect(navigateCalls).toEqual([{ screenId: "vehicle-detail", entityId: "abc" }]);
    expect(setSearchParamsCalls).toHaveLength(1);
    expect(setSearchParamsCalls[0]).toMatchObject({
      tab: "channels",
      name: "Vehicle A",
      [RETURN_TO_PARAM]: "vehicle-list",
    });
  });

  test("entity-target: tab is included in the navigate search params", () => {
    const { nav, setSearchParamsCalls } = recordingNav();

    pressRecordAction(nav, toVehicleEntity, { id: "abc" }, undefined);

    expect(setSearchParamsCalls).toEqual([{ tab: "channels" }]);
  });

  test("entity-target: carries returnTo when the target resolves away from the host", () => {
    const { nav, navigateCalls, setSearchParamsCalls } = recordingNav(hrefForVehicleDetail);

    pressRecordAction(nav, toVehicleEntity, { id: "abc" }, host);

    expect(navigateCalls).toEqual([{ entity: "vehicle", id: "abc" }]);
    expect(setSearchParamsCalls).toEqual([{ tab: "channels", [RETURN_TO_PARAM]: "vehicle-list" }]);
  });

  test("no tab set: search params carry no tab key", () => {
    const { nav, setSearchParamsCalls } = recordingNav();
    const action: RowActionNavigate = { ...toVehicleDetail, params: { pick: ["name"] } };

    pressRecordAction(nav, action, namedRecord, host);

    expect(setSearchParamsCalls).toHaveLength(1);
    expect(setSearchParamsCalls[0]).not.toHaveProperty("tab");
  });
});

describe("buildProjectionToolbarActions — navigate.tab", () => {
  test("tab lands in the setSearchParams call", () => {
    const { nav, navigateCalls, setSearchParamsCalls } = recordingNav();

    triggerToolbarNavigate(nav, "view-channels", "vehicle-detail", { host: undefined });

    expect(navigateCalls).toEqual([{ screenId: "vehicle-detail" }]);
    expect(setSearchParamsCalls).toEqual([{ tab: "channels" }]);
  });

  test("navigatePrefill and tab survive into one setSearchParams call, plus returnTo with a host", () => {
    const { nav, setSearchParamsCalls } = recordingNav();

    triggerToolbarNavigate(nav, "create-channel", "channel-create", {
      navigatePrefill: { vehicleId: "abc" },
      host,
    });

    expect(setSearchParamsCalls).toHaveLength(1);
    expect(setSearchParamsCalls[0]).toMatchObject({
      tab: "channels",
      vehicleId: "abc",
      [RETURN_TO_PARAM]: "vehicle-list",
    });
  });
});

describe("runProjectionRowNavigate — entity target carries returnTo", () => {
  test("host and tab: navigate gets the ObjectTarget, returnTo and tab land together", () => {
    const { nav, navigateCalls, setSearchParamsCalls } = recordingNav(hrefForVehicleDetail);

    runProjectionRowNavigate(nav, toVehicleEntity, { id: "abc", values: { id: "abc" } }, host);

    expect(navigateCalls).toEqual([{ entity: "vehicle", id: "abc" }]);
    expect(setSearchParamsCalls).toEqual([{ tab: "channels", [RETURN_TO_PARAM]: "vehicle-list" }]);
  });
});
