import { describe, expect, mock, test } from "bun:test";
import type { Dispatcher } from "../../headless/index.ts";
import { buildDownloadToolbarAction, runDownloadQuery } from "../download-actions.ts";
import { buildExportCsvToolbarAction } from "../export-csv-toolbar-action.ts";

const translate = (key: string) => `t(${key})`;
const gate = { query: "ops:query:gate", field: "show", eq: true } as const;

function dispatcherAnswering(data: unknown): Dispatcher {
  return { query: async () => ({ isSuccess: true, data }) } as unknown as Dispatcher;
}

describe("toolbar disabledReason on download and exportCsv", () => {
  test("a query-gated download action carries its translated reason", () => {
    const button = buildDownloadToolbarAction(
      {
        kind: "download",
        id: "dl",
        label: "actions.download",
        query: "files:query:link",
        disabled: gate,
        disabledReason: "reasons.noFile",
      },
      translate,
      dispatcherAnswering({}),
      {},
      () => {},
    );
    expect(button.disabledReason).toBe("t(reasons.noFile)");
    expect(button.disabled).toBeUndefined();
  });

  test("a query-gated exportCsv action carries its translated reason", () => {
    const button = buildExportCsvToolbarAction(
      {
        kind: "exportCsv",
        id: "csv",
        label: "actions.export",
        query: "x:query:csv",
        disabled: gate,
        disabledReason: "reasons.noRows",
      },
      translate,
      dispatcherAnswering({}),
      {},
      () => {},
    );
    expect(button.disabledReason).toBe("t(reasons.noRows)");
  });
});

describe("runDownloadQuery url check", () => {
  test.each([
    "https://cdn.example.com/a.pdf",
    "http://localhost:9000/a.pdf",
    "/api/files/link/abc",
  ])("hands %s to the downloader", async (url) => {
    const downloader = mock(() => {});
    await runDownloadQuery(
      dispatcherAnswering({ fileName: "a.pdf", url }),
      "q",
      {},
      translate,
      downloader,
    );
    expect(downloader).toHaveBeenCalledWith("a.pdf", url);
  });

  test.each(["//evil.test/x", "javascript:alert(1)"])("rejects %s", async (url) => {
    const downloader = mock(() => {});
    await expect(
      runDownloadQuery(
        dispatcherAnswering({ fileName: "a.pdf", url }),
        "q",
        {},
        translate,
        downloader,
      ),
    ).rejects.toThrow("t(kumiko.download.failed)");
    expect(downloader).not.toHaveBeenCalled();
  });
});
