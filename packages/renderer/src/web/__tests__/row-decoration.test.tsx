// rowDecoration: computed row fields from an app query, merged into projectionList and entityList rows.
import { describe, expect, test } from "bun:test";
import type {
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { mergeRowDecoration, useRowDecoration } from "../../app/use-row-decoration.ts";
import { DispatcherProvider, KumikoScreen, useQuery } from "../../index.ts";
import {
  act,
  createMockDispatcher,
  type MockQueryHandler,
  render,
  screen,
  taskEntity,
  waitFor,
} from "./test-utils.tsx";

const DECORATION_QUERY = "shop:query:order:decorate";
const LIST_QUERY = "shop:query:order:list";

const projectionList: ProjectionListScreenDefinition = {
  id: "orders",
  type: "projectionList",
  query: LIST_QUERY,
  rowToneField: "tone",
  rowDecoration: { query: DECORATION_QUERY, params: { scope: "mine" } },
  columns: [{ field: "name" }, { field: "next", hint: { detailField: "due" } }, { field: "stage" }],
};

const entityList: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  rowToneField: "tone",
  rowDecoration: { query: "shop:query:task:decorate" },
  columns: ["title", { field: "stage", label: "Stage" }],
};

type Call = { readonly type: string; readonly payload: unknown };

function mockQueries(
  rows: readonly Record<string, unknown>[],
  decoration: (call: Call) => unknown,
  listQuery: string,
): { readonly query: MockQueryHandler; readonly calls: Call[] } {
  const calls: Call[] = [];
  const query: MockQueryHandler = async (type: string, payload: unknown) => {
    calls.push({ type, payload });
    if (type === listQuery) return { isSuccess: true, data: { rows, nextCursor: null } };
    const answer = decoration({ type, payload });
    return answer instanceof Error
      ? {
          isSuccess: false,
          error: {
            code: "boom",
            httpStatus: 500,
            i18nKey: "errors.internal",
            message: answer.message,
          },
        }
      : { isSuccess: true, data: answer };
  };
  return { query, calls };
}

function renderProjection(query: MockQueryHandler): void {
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
      <KumikoScreen
        schema={{ featureName: "shop", entities: {}, screens: [projectionList] }}
        qn="shop:screen:orders"
      />
    </DispatcherProvider>,
  );
}

function renderEntity(query: MockQueryHandler): void {
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
      <KumikoScreen
        schema={{ featureName: "shop", entities: { task: taskEntity }, screens: [entityList] }}
        qn="shop:screen:task-list"
      />
    </DispatcherProvider>,
  );
}

const ORDER_ROWS = [
  { id: "o1", name: "Order 1", stage: "raw" },
  { id: "o2", name: "Order 2", stage: "raw" },
];

function decorateOrders(): unknown {
  return {
    rows: [
      { id: "o1", next: "Call customer", due: "today", tone: "bad", stage: "overdue" },
      { id: "o2", next: "Ship it", due: "Friday", tone: "ok" },
    ],
  };
}

describe("projectionList rowDecoration", () => {
  test("one call with the page ids and params merges fields, tone stripe and collisions into the rows", async () => {
    const { query, calls } = mockQueries(ORDER_ROWS, decorateOrders, LIST_QUERY);
    renderProjection(query);
    await waitFor(() => screen.getByText("Call customer"));

    const decorationCalls = calls.filter((call) => call.type === DECORATION_QUERY);
    expect(decorationCalls).toHaveLength(1);
    expect(decorationCalls[0]?.payload).toEqual({ scope: "mine", ids: ["o1", "o2"] });
    screen.getByText("today");
    expect(screen.getByText("Order 1").closest("tr")?.className).toContain("--color-status-bad");
    expect(screen.getByText("Order 2").closest("tr")?.className).toContain("--color-status-ok");
    expect(screen.getByTestId("cell-o1-stage").textContent).toBe("overdue");
    expect(screen.getByTestId("cell-o2-stage").textContent).toBe("raw");
  });

  test("a failing decoration query leaves the plain rows without an error state", async () => {
    const { query, calls } = mockQueries(
      ORDER_ROWS,
      () => new Error("decoration down"),
      LIST_QUERY,
    );
    renderProjection(query);
    await waitFor(() => expect(calls.some((call) => call.type === DECORATION_QUERY)).toBe(true));
    await waitFor(() => screen.getByText("Order 1"));
    expect(screen.getAllByText("raw")).toHaveLength(2);
    expect(screen.queryByText("decoration down")).toBeNull();
    expect(screen.queryByText("Call customer")).toBeNull();
  });
});

describe("entityList rowDecoration", () => {
  test("a column on a decoration field renders as plain text with its label", async () => {
    const rows = [{ id: "t1", title: "Write report", count: 1, done: false }];
    const { query, calls } = mockQueries(
      rows,
      () => ({ rows: [{ id: "t1", stage: "In review", tone: "warn" }] }),
      "shop:query:task:list",
    );
    renderEntity(query);
    await waitFor(() => screen.getByText("In review"));

    screen.getByText("Stage");
    expect(screen.getByText("Write report").closest("tr")?.className).toContain(
      "--color-status-warn",
    );
    const decorationCalls = calls.filter((call) => call.type === "shop:query:task:decorate");
    expect(decorationCalls).toHaveLength(1);
    expect(decorationCalls[0]?.payload).toEqual({ ids: ["t1"] });
  });
});

describe("mergeRowDecoration", () => {
  const rows = [
    { id: "a", name: "A", stage: "raw" },
    { id: "b", name: "B" },
  ];

  test("decoration fields win and the row id is kept", () => {
    const merged = mergeRowDecoration(rows, { rows: [{ id: "a", stage: "done", extra: 1 }] });
    expect(merged[0]).toEqual({ id: "a", name: "A", stage: "done", extra: 1 });
    expect(merged[1]).toBe(rows[1]);
  });

  test("foreign ids and malformed entries are ignored", () => {
    const answer = { rows: [{ id: "zzz", stage: "x" }, null, "a", { stage: "no id" }, { id: 7 }] };
    expect(mergeRowDecoration(rows, answer)).toEqual(rows);
  });

  test.each([[null], [undefined], ["x"], [[]], [{}], [{ rows: "nope" }]])(
    "a malformed answer %p changes nothing",
    (answer) => {
      expect(mergeRowDecoration(rows, answer)).toBe(rows);
    },
  );
});

type HarnessRow = Readonly<Record<string, unknown>>;

function Harness({
  rows,
  resetKey,
  token,
  unshownChanges = 0,
}: {
  readonly rows: readonly HarnessRow[];
  readonly resetKey: string;
  readonly token: unknown;
  readonly unshownChanges?: number;
}) {
  const decorated = useRowDecoration({ query: DECORATION_QUERY }, rows, token, resetKey, {
    unshownChanges,
  });
  return <p data-testid="out">{decorated.map((row) => String(row["stage"])).join(",")}</p>;
}

function renderHarness(
  initial: readonly HarnessRow[],
  isUndecorated: (id: string, callNumber: number) => boolean = () => false,
) {
  const calls: Call[] = [];
  const query: MockQueryHandler = async (type: string, payload: unknown) => {
    calls.push({ type, payload });
    const ids = (payload as { ids: string[] }).ids;
    return {
      isSuccess: true,
      data: {
        rows: ids
          .filter((id) => !isUndecorated(id, calls.length))
          .map((id) => ({ id, stage: `${id}${calls.length}` })),
      },
    };
  };
  const dispatcher = createMockDispatcher({ query });
  const tree = (rows: readonly HarnessRow[], resetKey: string, token: unknown = rows) => (
    <DispatcherProvider dispatcher={dispatcher}>
      <Harness rows={rows} resetKey={resetKey} token={token} />
    </DispatcherProvider>
  );
  const view = render(tree(initial, "k1"));
  return {
    calls,
    rerender: (rows: readonly HarnessRow[], resetKey = "k1", token?: unknown) =>
      view.rerender(tree(rows, resetKey, token)),
  };
}

// Shares the decoration's request, so the test sees when its refresh has failed.
function Failure({ ids = ["a"] }: { readonly ids?: readonly string[] }) {
  const { error } = useQuery(DECORATION_QUERY, { ids });
  return <p data-testid="error">{error?.code ?? ""}</p>;
}

describe("useRowDecoration after a failed refresh", () => {
  test.each([
    ["network_error", "kept"],
    ["access_denied", "raw"],
  ])("%s shows the rows %s", async (code, shown) => {
    let failing = false;
    const query: MockQueryHandler = async () =>
      failing
        ? {
            isSuccess: false,
            error: {
              code,
              httpStatus: code === "access_denied" ? 403 : 0,
              i18nKey: "",
              message: code,
            },
          }
        : { isSuccess: true, data: { rows: [{ id: "a", stage: "kept" }] } };
    const dispatcher = createMockDispatcher({ query });
    const tree = (rows: readonly HarnessRow[]) => (
      <DispatcherProvider dispatcher={dispatcher}>
        <Harness rows={rows} resetKey="k1" token={rows} />
        <Failure />
      </DispatcherProvider>
    );
    const view = render(tree([{ id: "a", stage: "raw" }]));
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("kept"));

    failing = true;
    view.rerender(tree([{ id: "a", stage: "raw" }]));
    await waitFor(() => expect(screen.getByTestId("error").textContent).toBe(code));
    expect(screen.getByTestId("out").textContent).toBe(shown);
  });
});

describe("useRowDecoration recovery", () => {
  const failure = (code: string, httpStatus = code === "access_denied" ? 403 : 0) => ({
    isSuccess: false as const,
    error: { code, httpStatus, i18nKey: "", message: code },
  });

  test("a server error followed by the identical answer shows the decoration again", async () => {
    let failing = false;
    const query: MockQueryHandler = async () =>
      failing
        ? failure("internal_error", 500)
        : { isSuccess: true, data: { rows: [{ id: "a", stage: "kept" }] } };
    const dispatcher = createMockDispatcher({ query });
    const tree = (rows: readonly HarnessRow[]) => (
      <DispatcherProvider dispatcher={dispatcher} retainedAnswers={5}>
        <Harness rows={rows} resetKey="k1" token={rows} />
        <Failure />
      </DispatcherProvider>
    );
    const view = render(tree([{ id: "a", stage: "raw" }]));
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("kept"));

    failing = true;
    view.rerender(tree([{ id: "a", stage: "raw" }]));
    await waitFor(() => expect(screen.getByTestId("error").textContent).toBe("internal_error"));

    failing = false;
    view.rerender(tree([{ id: "a", stage: "raw" }]));
    await waitFor(() => expect(screen.getByTestId("error").textContent).toBe(""));
    expect(screen.getByTestId("out").textContent).toBe("kept");
  });

  test("after a network error the next list answer with the same ids asks again", async () => {
    let failing = false;
    let stage = "v1";
    const query: MockQueryHandler = async () =>
      failing
        ? failure("network_error")
        : { isSuccess: true, data: { rows: [{ id: "a", stage }] } };
    const dispatcher = createMockDispatcher({ query });
    const tree = (rows: readonly HarnessRow[]) => (
      <DispatcherProvider dispatcher={dispatcher}>
        <Harness rows={rows} resetKey="k1" token={rows} />
        <Failure />
      </DispatcherProvider>
    );
    const view = render(tree([{ id: "a", stage: "raw" }]));
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("v1"));

    failing = true;
    view.rerender(tree([{ id: "a", stage: "raw" }]));
    await waitFor(() => expect(screen.getByTestId("error").textContent).toBe("network_error"));

    failing = false;
    stage = "v2";
    view.rerender(tree([{ id: "a", stage: "raw" }]));
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("v2"));
  });

  test("a refused decoration is not shown again after a later network error", async () => {
    let answer: "ok" | "access_denied" | "network_error" = "ok";
    const query: MockQueryHandler = async () =>
      answer === "ok"
        ? {
            isSuccess: true,
            data: {
              rows: [
                { id: "a", stage: "kept" },
                { id: "b", stage: "kept" },
              ],
            },
          }
        : failure(answer);
    const dispatcher = createMockDispatcher({ query });
    const both = [
      { id: "a", stage: "raw" },
      { id: "b", stage: "raw" },
    ];
    const tree = (rows: readonly HarnessRow[], probeIds: readonly string[]) => (
      <DispatcherProvider dispatcher={dispatcher}>
        <Harness rows={rows} resetKey="k1" token={rows} />
        <Failure ids={probeIds} />
      </DispatcherProvider>
    );
    const view = render(tree(both, ["a", "b"]));
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("kept,kept"));

    answer = "access_denied";
    view.rerender(tree([...both], ["a", "b"]));
    await waitFor(() => expect(screen.getByTestId("error").textContent).toBe("access_denied"));

    answer = "network_error";
    view.rerender(tree([{ id: "b", stage: "raw" }], ["b"]));
    await waitFor(() => expect(screen.getByTestId("error").textContent).toBe("network_error"));
    expect(screen.getByTestId("out").textContent).toBe("raw");
  });
});

describe("useRowDecoration and records outside the list", () => {
  const rows = [{ id: "a" }];
  function countingTree() {
    const server = { stage: "none down" };
    const calls: unknown[] = [];
    const query: MockQueryHandler = async (_type, payload) => {
      calls.push(payload);
      return { isSuccess: true, data: { rows: [{ id: "a", stage: server.stage }] } };
    };
    const dispatcher = createMockDispatcher({ query });
    const tree = (unshownChanges: number, shown = true) => (
      <DispatcherProvider dispatcher={dispatcher} retainedAnswers={5}>
        {shown && (
          <Harness rows={rows} resetKey="k1" token={rows} unshownChanges={unshownChanges} />
        )}
      </DispatcherProvider>
    );
    return { server, calls, tree };
  }
  const shownText = () => screen.getByTestId("out").textContent;

  test("a changed record that is no row asks again, also after an unchanged answer", async () => {
    const { server, calls, tree } = countingTree();
    const view = render(tree(0));
    await waitFor(() => expect(shownText()).toBe("none down"));

    view.rerender(tree(1));
    await waitFor(() => expect(calls).toHaveLength(2));
    server.stage = "1 down";
    view.rerender(tree(2));
    await waitFor(() => expect(shownText()).toBe("1 down"));
    expect(calls).toHaveLength(3);
  });

  test("a reopened list shows the kept decoration first and then the fresh one", async () => {
    const { server, tree } = countingTree();
    const view = render(tree(0));
    await waitFor(() => expect(shownText()).toBe("none down"));

    view.rerender(tree(0, false));
    // The hub lets go of an entry in a microtask.
    await act(async () => {});
    server.stage = "1 down";
    view.rerender(tree(0));
    expect(shownText()).toBe("none down");
    await waitFor(() => expect(shownText()).toBe("1 down"));
  });
});

describe("useRowDecoration call count", () => {
  test("a new list answer with the same ids refetches once", async () => {
    const { calls, rerender } = renderHarness([{ id: "a" }]);
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a1"));

    rerender([{ id: "a" }]);
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a2"));
    expect(calls).toHaveLength(2);
  });

  test("after a swap of one row of fifty only that id is asked for again", async () => {
    const fifty: HarnessRow[] = Array.from({ length: 50 }, (_, index) => ({ id: `r${index}` }));
    const { calls, rerender } = renderHarness(fifty);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.payload).toEqual({ ids: fifty.map((row) => row["id"]) });

    // Same answer (same token), same row objects except r7, which a live swap replaced.
    rerender(
      fifty.map((row) => (row["id"] === "r7" ? { id: "r7" } : row)),
      "k1",
      fifty,
    );
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.payload).toEqual({ ids: ["r7"] });
  });

  test("an identical complete answer of 50 rows asks for all 50 ids again", async () => {
    const fifty: HarnessRow[] = Array.from({ length: 50 }, (_, index) => ({ id: `r${index}` }));
    const { calls, rerender } = renderHarness(fifty);
    await waitFor(() => expect(calls).toHaveLength(1));

    // A new answer array holding the very same row objects, as structural sharing delivers it.
    rerender([...fifty]);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.payload).toEqual({ ids: fifty.map((row) => row["id"]) });
  });

  test("a reload that rebuilt every row asks for all ids again", async () => {
    const { calls, rerender } = renderHarness([{ id: "a" }, { id: "b" }]);
    await waitFor(() => expect(calls).toHaveLength(1));

    rerender([{ id: "a" }, { id: "b" }]);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.payload).toEqual({ ids: ["a", "b"] });
  });

  test("an appended page sends only the new ids and keeps the earlier decoration", async () => {
    const { calls, rerender } = renderHarness([{ id: "a" }]);
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a1"));

    rerender([{ id: "a" }, { id: "b" }]);
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a1,b2"));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.payload).toEqual({ ids: ["b"] });
  });

  test("a resetKey change sends every id again and drops the earlier decoration", async () => {
    const { calls, rerender } = renderHarness([{ id: "a" }, { id: "b" }]);
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a1,b1"));

    rerender([{ id: "a" }, { id: "b" }], "k2");
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a2,b2"));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.payload).toEqual({ ids: ["a", "b"] });
  });

  test("a refetch of loaded pages asks in batches of the first page and drops removed decoration", async () => {
    const { calls, rerender } = renderHarness(
      [{ id: "a" }, { id: "b" }],
      (id, callNumber) => id === "d" && callNumber > 2,
    );
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a1,b1"));
    rerender([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }]);
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a1,b1,c2,d2"));

    rerender([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }].map((row) => ({ ...row })));
    await waitFor(() => expect(screen.getByTestId("out").textContent).toBe("a3,b3,c4,undefined"));

    expect(calls.map((call) => (call.payload as { ids: string[] }).ids)).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  test("an empty page sends no decoration call", async () => {
    const { calls } = renderHarness([]);
    await Promise.resolve();
    expect(calls).toHaveLength(0);
  });
});
