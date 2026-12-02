import { describe, expect, mock, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, TextFileSaverProvider } from "../../index.ts";
import {
  createMockDispatcher,
  fireEvent,
  type MockQueryHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const EXPORT_QUERY = "status:query:maintenance:export";

const exportScreen: ProjectionListScreenDefinition = {
  id: "maintenance-list",
  type: "projectionList",
  query: "status:query:maintenance:upcoming",
  columns: [{ field: "name", label: "status:col:name" }],
  searchable: true,
  toolbarActions: [
    { kind: "exportCsv", id: "export", label: "status:action:export", query: EXPORT_QUERY },
  ],
};

const schema: FeatureSchema = { featureName: "status", entities: {}, screens: [exportScreen] };

function setup(
  exportResult: ReturnType<MockQueryHandler>,
  saver = mock((_f: string, _t: string) => {}),
) {
  const exportQuery = mock((_qn: string, _payload: unknown) => exportResult);
  const dispatcher = createMockDispatcher({
    query: async (qn: string, payload: unknown) =>
      qn === EXPORT_QUERY
        ? exportQuery(qn, payload)
        : { isSuccess: true, data: { rows: [{ id: "m1", name: "DB-Upgrade" }], nextCursor: null } },
  });
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <TextFileSaverProvider saver={saver}>
        <KumikoScreen schema={schema} qn="status:screen:maintenance-list" />
      </TextFileSaverProvider>
    </DispatcherProvider>,
  );
  return { exportQuery, saver };
}

describe("projectionList toolbarActions exportCsv", () => {
  test("click calls the query with the list filter, without paging, and saves the file", async () => {
    const { exportQuery, saver } = setup({
      isSuccess: true,
      data: { fileName: "rows.csv", csv: "a;b" },
    });
    await waitFor(() => screen.getByText("DB-Upgrade"));

    fireEvent.click(screen.getByRole("button", { name: "status:action:export" }));

    await waitFor(() => expect(saver).toHaveBeenCalledWith("rows.csv", "a;b"));
    expect(exportQuery).toHaveBeenCalledTimes(1);
    const payload = exportQuery.mock.calls[0]?.[1] as Record<string, unknown>;
    for (const paging of [
      "limit",
      "offset",
      "cursor",
      "before",
      "sort",
      "sortDirection",
      "totalCount",
    ]) {
      expect(payload).not.toHaveProperty(paging);
    }
  });

  test("a failing query shows its error and saves nothing", async () => {
    const { saver } = setup({
      isSuccess: false,
      error: {
        code: "internal_error",
        httpStatus: 500,
        i18nKey: "status.errors.export-failed",
        message: "export failed",
      },
    });
    await waitFor(() => screen.getByText("DB-Upgrade"));

    fireEvent.click(screen.getByRole("button", { name: "status:action:export" }));

    await waitFor(() => screen.getByText(/export-failed|export failed/));
    expect(saver).not.toHaveBeenCalled();
  });

  test("without a file saver (native) the action is not shown", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { rows: [{ id: "m1", name: "DB-Upgrade" }], nextCursor: null },
      }),
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="status:screen:maintenance-list" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByText("DB-Upgrade"));
    expect(screen.queryByRole("button", { name: "status:action:export" })).toBeNull();
  });
});
