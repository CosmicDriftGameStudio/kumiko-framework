import { describe, expect, mock, test } from "bun:test";
import { TextFileSaverProvider } from "../../index.ts";
import { type Answer, click, mountScreen, screen, waitFor } from "./test-utils.tsx";

const EXPORT_QUERY = "status:query:maintenance:export";

async function mountMaintenanceList(answer: Answer, withSaver = true) {
  const saver = mock((_fileName: string, _text: string) => {});
  const view = mountScreen(
    {
      id: "maintenance-list",
      type: "projectionList",
      query: "status:query:maintenance:upcoming",
      columns: [{ field: "name", label: "status:col:name" }],
      searchable: true,
      toolbarActions: [
        { kind: "exportCsv", id: "export", label: "status:action:export", query: EXPORT_QUERY },
      ],
    },
    {
      data: { rows: [{ id: "m1", name: "DB-Upgrade" }], nextCursor: null },
      answers: { [EXPORT_QUERY]: answer },
      frame: (list) =>
        withSaver ? <TextFileSaverProvider saver={saver}>{list}</TextFileSaverProvider> : list,
    },
  );
  await screen.findByText("DB-Upgrade");
  return { ...view, saver };
}

const exportButton = () => screen.getByRole("button", { name: "status:action:export" });

describe("projectionList toolbarActions exportCsv", () => {
  test("click calls the query with the list filter, without paging, and saves the file", async () => {
    const { queries, saver } = await mountMaintenanceList({ fileName: "rows.csv", csv: "a;b" });
    await click(exportButton());
    await waitFor(() => expect(saver).toHaveBeenCalledWith("rows.csv", "a;b"));
    expect(queries.filter(({ type }) => type === EXPORT_QUERY)).toEqual([
      { type: EXPORT_QUERY, payload: {} },
    ]);
  });

  test("a failing query shows its error and saves nothing", async () => {
    const { saver } = await mountMaintenanceList({
      isSuccess: false,
      error: {
        code: "internal_error",
        httpStatus: 500,
        i18nKey: "status.errors.export-failed",
        message: "export failed",
      },
    });
    await click(exportButton());
    await screen.findByText(/export-failed|export failed/);
    expect(saver).not.toHaveBeenCalled();
  });

  test("without a file saver (native) the action is not shown", async () => {
    await mountMaintenanceList(null, false);
    expect(screen.queryByRole("button", { name: "status:action:export" })).toBeNull();
  });
});
