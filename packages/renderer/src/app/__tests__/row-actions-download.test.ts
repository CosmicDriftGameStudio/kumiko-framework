import { describe, expect, test } from "bun:test";
import type { RowActionDownload } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher } from "../../headless/index.ts";
import { createMockDispatcher } from "../../testing.ts";
import type { NavApi } from "../nav.tsx";
import { buildRecordActions } from "../row-actions.ts";

const nav: NavApi = {
  route: undefined,
  navigate: () => {},
  replace: () => {},
  hrefFor: () => "",
  searchParams: {},
  setSearchParams: () => {},
};

const action: RowActionDownload = {
  kind: "download",
  id: "pdf",
  label: "actions.pdf",
  query: "shop:query:order:pdf",
  payload: { map: { orderId: "id" } },
};

function build(answer: unknown, downloads: Array<[string, string]>) {
  const calls: Array<{ type: string; payload: unknown }> = [];
  const dispatcher: Dispatcher = createMockDispatcher({
    query: async (type: string, payload: unknown) => {
      calls.push({ type, payload });
      return { isSuccess: true, data: answer };
    },
  });
  const actions = buildRecordActions({
    actions: [action],
    record: { id: "o1" },
    translate: (key) => key,
    nav,
    host: undefined,
    dispatcher,
    openDrawer: () => {},
    onWriteSuccess: async () => {},
    downloadUrl: (fileName, url) => downloads.push([fileName, url]),
  });
  return { actions, calls };
}

describe("buildRecordActions download", () => {
  test("runs the query with the mapped payload and hands the file to the downloader", async () => {
    const downloads: Array<[string, string]> = [];
    const { actions, calls } = build({ fileName: "a.pdf", url: "/files/a.pdf" }, downloads);
    expect(actions?.[0]?.icon).toBe("download");
    await actions?.[0]?.onPress();
    expect(calls).toEqual([{ type: "shop:query:order:pdf", payload: { orderId: "o1" } }]);
    expect(downloads).toEqual([["a.pdf", "/files/a.pdf"]]);
  });

  test("rejects an unsafe url without downloading", async () => {
    const downloads: Array<[string, string]> = [];
    const { actions } = build({ fileName: "a.pdf", url: "javascript:alert(1)" }, downloads);
    await expect(Promise.resolve(actions?.[0]?.onPress())).rejects.toBeDefined();
    expect(downloads).toEqual([]);
  });
});
