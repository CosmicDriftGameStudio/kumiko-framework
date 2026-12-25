import { describe, expect, test } from "bun:test";
import type { ToolTurnPayload } from "../../types.ts";
import {
  isAlreadyOpenResult,
  isCurrentPage,
  type NavigateTarget,
  navigateTargetOf,
  openedScreenOf,
  screenOpenOf,
  shortScreenId,
  withRecordIdParam,
} from "../navigate-target.ts";

function toolPayload(over: Partial<ToolTurnPayload>): ToolTurnPayload {
  return { kind: "tool", toolCallId: "c1", toolName: "navigate", input: {}, ok: true, ...over };
}

describe("navigateTargetOf", () => {
  test("reads the navigate result and rejects anything else", () => {
    expect(
      navigateTargetOf({ kind: "navigate", screenId: "a:screen:b", params: { id: "1" } }),
    ).toEqual({ screenId: "a:screen:b", params: { id: "1" } });
    expect(navigateTargetOf({ kind: "open_form", screenId: "b", params: {} })).toBeUndefined();
    expect(navigateTargetOf({ kind: "navigate", screenId: "b", params: { n: 1 } })).toBeUndefined();
    expect(navigateTargetOf({ kind: "navigate", params: {} })).toBeUndefined();
    expect(navigateTargetOf(undefined)).toBeUndefined();
  });
});

describe("shortScreenId", () => {
  test("keeps the last segment, a short id stays as it is", () => {
    expect(shortScreenId("x:screen:tenant-list")).toBe("tenant-list");
    expect(shortScreenId("tenant-list")).toBe("tenant-list");
  });
});

describe("withRecordIdParam", () => {
  const screens = [
    { id: "run-detail", type: "projectionDetail", detailFor: "run", params: ["runId"] },
    { id: "tenant-detail", type: "entityEdit", detailFor: "tenant", params: ["id"] },
  ];
  test("renames the record param of the screen to id and keeps the others", () => {
    expect(
      withRecordIdParam({ screenId: "run-detail", params: { runId: "7", tab: "x" } }, screens),
    ).toEqual({ screenId: "run-detail", params: { id: "7", tab: "x" } });
  });
  test("finds the screen across qualified and short ids", () => {
    expect(
      withRecordIdParam({ screenId: "feat:screen:run-detail", params: { runId: "7" } }, screens),
    ).toEqual({ screenId: "feat:screen:run-detail", params: { id: "7" } });
    expect(
      withRecordIdParam({ screenId: "run-detail", params: { runId: "7" } }, [
        {
          id: "other:screen:run-detail",
          type: "projectionDetail",
          detailFor: "run",
          params: ["runId"],
        },
      ]),
    ).toEqual({ screenId: "run-detail", params: { id: "7" } });
  });
  test("a qualified target hits its own screen when two features share the short name", () => {
    const sameShortName = [
      {
        id: "offers:screen:item-detail",
        type: "projectionDetail",
        detailFor: "offer",
        params: ["offerId"],
      },
      {
        id: "listings:screen:item-detail",
        type: "projectionDetail",
        detailFor: "listing",
        params: ["listingId"],
      },
    ];
    expect(
      withRecordIdParam(
        { screenId: "listings:screen:item-detail", params: { listingId: "l1" } },
        sameShortName,
      ),
    ).toEqual({ screenId: "listings:screen:item-detail", params: { id: "l1" } });
    expect(
      withRecordIdParam(
        { screenId: "offers:screen:item-detail", params: { offerId: "o1" } },
        sameShortName,
      ),
    ).toEqual({ screenId: "offers:screen:item-detail", params: { id: "o1" } });
  });
  test("leaves a target without that param, with id or on an unknown screen alone", () => {
    const targets: readonly NavigateTarget[] = [
      { screenId: "run-detail", params: { id: "7" } },
      { screenId: "tenant-detail", params: { id: "r1" } },
      { screenId: "elsewhere", params: { runId: "7" } },
    ];
    for (const target of targets) {
      expect(withRecordIdParam(target, screens)).toEqual(target);
    }
  });
});

describe("isCurrentPage", () => {
  const list = { screenId: "tenant-list", params: {} };
  const page = { screenId: "tenant-detail", recordId: "r1" };
  test("compares the last segment of a qualified screen id", () => {
    const qualified = { screenId: "x:screen:tenant-list", params: {} };
    expect(isCurrentPage(qualified, { screenId: "tenant-list" }, {})).toBe(true);
    expect(isCurrentPage(list, { screenId: "other" }, {})).toBe(false);
    expect(isCurrentPage(list, undefined, {})).toBe(false);
  });
  test("an explicit params object, even an empty one, is a new view", () => {
    expect(isCurrentPage(list, { screenId: "tenant-list" }, { params: {} })).toBe(false);
    expect(
      isCurrentPage(
        { screenId: "tenant-list", params: { status: "open" } },
        { screenId: "tenant-list" },
        { params: { status: "open" } },
      ),
    ).toBe(false);
  });
  test("a record is the same page only for its own id and no further params", () => {
    expect(isCurrentPage({ screenId: "tenant-detail", params: { id: "r1" } }, page, {})).toBe(true);
    expect(isCurrentPage({ screenId: "tenant-detail", params: { id: "r2" } }, page, {})).toBe(
      false,
    );
    expect(
      isCurrentPage({ screenId: "tenant-detail", params: { id: "r1", tab: "x" } }, page, {}),
    ).toBe(false);
    expect(isCurrentPage({ screenId: "tenant-detail", params: {} }, page, { params: {} })).toBe(
      false,
    );
  });
});

describe("isAlreadyOpenResult", () => {
  test("only an explicit true counts", () => {
    expect(isAlreadyOpenResult({ kind: "navigate", alreadyOpen: true })).toBe(true);
    expect(isAlreadyOpenResult({ kind: "navigate", alreadyOpen: "yes" })).toBe(false);
    expect(isAlreadyOpenResult({ kind: "navigate" })).toBe(false);
    expect(isAlreadyOpenResult(undefined)).toBe(false);
  });
});

describe("openedScreenOf", () => {
  const data = { kind: "navigate", screenId: "tenant-list", params: {} };
  test("a successful navigate turn names its target", () => {
    expect(openedScreenOf(toolPayload({ data }))).toEqual({ screenId: "tenant-list", params: {} });
  });
  test("already open, failed or handler-backed turns name nothing", () => {
    expect(openedScreenOf(toolPayload({ data: { ...data, alreadyOpen: true } }))).toBeUndefined();
    expect(openedScreenOf(toolPayload({ data, ok: false }))).toBeUndefined();
    expect(openedScreenOf(toolPayload({ data, handlerQn: "a:query:b" }))).toBeUndefined();
  });
});

describe("screenOpenOf", () => {
  test("id becomes the entity id, the other params search params", () => {
    expect(screenOpenOf({ screenId: "s", params: { id: "7", tab: "x" } })).toEqual({
      target: { screenId: "s", entityId: "7" },
      searchParams: { tab: "x" },
    });
    expect(screenOpenOf({ screenId: "s", params: {} })).toEqual({
      target: { screenId: "s" },
      searchParams: {},
    });
  });
});
