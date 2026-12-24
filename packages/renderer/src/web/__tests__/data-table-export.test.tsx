import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { absent, byId, mountTable } from "./_table-stage.tsx";
import { fireEvent, screen, waitFor } from "./test-utils.tsx";

const payload = { search: "ada", filters: [{ field: "city", op: "eq", value: "Wien" }] };
const exportList = {
  screen: "shop:screen:item-list",
  screenShortId: "item-list",
  payload,
  columns: ["city", "name"],
};

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
});

/** Clicks the export button of a table whose server gives this answer. */
function clickExport(answer: Response | Promise<Response>) {
  const requests: [url: string, init: RequestInit][] = [];
  const downloads: string[] = [];
  const answerRequest = async (...request: (typeof requests)[number]) => {
    requests.push(request);
    return answer;
  };
  globalThis.fetch = answerRequest as unknown as typeof fetch;
  spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push(this.download);
  });
  mountTable({ exportList });
  fireEvent.click(byId("list-export"));
  return { requests, downloads };
}

const xlsx = () => new Response(new Blob(["xlsx"]));

describe("DataTable export button", () => {
  test("posts screen, payload and visible column order, then saves the xlsx", async () => {
    const { requests, downloads } = clickExport(xlsx());
    await waitFor(() => expect(downloads).toHaveLength(1));
    const [[url, init] = []] = requests;
    expect([init?.method, url]).toStrictEqual(["POST", "/api/export/xlsx"]);
    expect(JSON.parse(String(init?.body))).toEqual({
      screen: "shop:screen:item-list",
      payload,
      columns: ["city", "name"],
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    expect(downloads[0]).toMatch(/^item-list-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(absent("list-export-hint")).toBe(true);
  });

  const tooMany = { error: { code: "export_too_many_rows", details: { maxRows: 5 } } };

  test.each([
    ["a 413 shows the narrow-the-filter hint", 413, tooMany, "status", /5/],
    ["any other failure shows an alert", 500, {}, "alert", /./],
  ])("%s and downloads nothing", async (_name, status, body, role, text) => {
    const { downloads } = clickExport(Response.json(body, { status }));
    const hint = await screen.findByTestId("list-export-hint");
    expect(hint.getAttribute("role")).toBe(role);
    expect(hint.textContent).toMatch(text);
    expect(downloads).toEqual([]);
  });

  test("the button is disabled while the request is running", async () => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    clickExport(promise);
    const disabled = () => byId("list-export").matches(":disabled");
    await waitFor(() => expect(disabled()).toBe(true));
    resolve(xlsx());
    await waitFor(() => expect(disabled()).toBe(false));
  });

  test("without an export descriptor there is no button", () => {
    mountTable();
    expect(absent("list-export")).toBe(true);
  });
});
