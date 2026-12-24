// rowDecoration: computed row fields from an app query, merged into projectionList and entityList rows.
import { describe, expect, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { mergeRowDecoration, useRowDecoration } from "../../app/use-row-decoration.ts";
import type { QueryResult } from "../../headless/index.ts";
import { DispatcherProvider, useQuery } from "../../index.ts";
import { alpha, failure, mountTasks, taskList } from "./_kumiko-screen-helpers.tsx";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const DECORATION_QUERY = "shop:query:order:decorate";
const LIST_QUERY = "shop:query:order:list";

describe("projectionList rowDecoration", () => {
  const orders: ProjectionListScreenDefinition = {
    id: "orders",
    type: "projectionList",
    query: LIST_QUERY,
    rowToneField: "tone",
    rowDecoration: { query: DECORATION_QUERY, params: { scope: "mine" } },
    columns: [
      { field: "name" },
      { field: "next", hint: { detailField: "due" } },
      { field: "stage" },
    ],
  };
  const orderRows = [
    { id: "o1", name: "Order 1", stage: "raw" },
    { id: "o2", name: "Order 2", stage: "raw" },
  ];
  const mountOrders = (decoration: unknown[] | QueryResult) =>
    mountTasks(orders, { answers: { [LIST_QUERY]: orderRows, [DECORATION_QUERY]: decoration } });
  const rowClass = (text: string) => screen.getByText(text).closest("tr")?.className;
  const stages = () => ["o1", "o2"].map((id) => screen.getByTestId(`cell-${id}-stage`).textContent);

  test("one call with the page ids and params merges fields, tone stripe and collisions", async () => {
    const { queries } = mountOrders([
      { id: "o1", next: "Call customer", due: "today", tone: "bad", stage: "overdue" },
      { id: "o2", next: "Ship it", due: "Friday", tone: "ok" },
    ]);
    await screen.findByText("Call customer");
    const payload = { scope: "mine", ids: ["o1", "o2"] };
    expect(queries.filter(({ type }) => type === DECORATION_QUERY)).toEqual([
      { type: DECORATION_QUERY, payload },
    ]);
    screen.getByText("today");
    expect(rowClass("Order 1")).toContain("--color-status-bad");
    expect(rowClass("Order 2")).toContain("--color-status-ok");
    expect(stages()).toEqual(["overdue", "raw"]);
  });

  test("a failing decoration query leaves the plain rows without an error state", async () => {
    const { queries } = mountOrders(failure({ message: "decoration down" }));
    await waitFor(() => expect(queries.map(({ type }) => type)).toContain(DECORATION_QUERY));
    await screen.findByText("Order 1");
    expect(stages()).toEqual(["raw", "raw"]);
    expect(screen.queryByText("decoration down")).toBeNull();
    expect(screen.queryByText("Call customer")).toBeNull();
  });

  test("an entityList column on a decoration field renders as plain text with its label", async () => {
    const list = taskList({
      rowToneField: "tone",
      rowDecoration: { query: DECORATION_QUERY },
      columns: ["title", { field: "stage", label: "Stage" }],
    });
    const { queries } = mountTasks(list, {
      data: { rows: [alpha], nextCursor: null },
      answers: { [DECORATION_QUERY]: [{ id: "r1", stage: "In review", tone: "warn" }] },
    });
    await screen.findByText("In review");
    screen.getByText("Stage");
    expect(rowClass("Alpha")).toContain("--color-status-warn");
    expect(queries.filter(({ type }) => type === DECORATION_QUERY)).toEqual([
      { type: DECORATION_QUERY, payload: { ids: ["r1"] } },
    ]);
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

type Row = Readonly<Record<string, unknown>>;
type HostProps = {
  readonly rows: readonly Row[];
  readonly resetKey?: string;
  /** Changes with every list answer; a live swap of single rows keeps it. */
  readonly token?: unknown;
};

function Stages({ rows, resetKey = "k1", token = rows }: HostProps) {
  const decorated = useRowDecoration({ query: DECORATION_QUERY }, rows, token, resetKey);
  return <p data-testid="stages">{decorated.map((row) => String(row["stage"])).join(",")}</p>;
}

// Shares the decoration's request, so the test sees when its refresh has failed.
function RequestError({ rows }: HostProps) {
  const { error } = useQuery(DECORATION_QUERY, { ids: rows.map((row) => row["id"]) });
  return <p data-testid="error">{error?.code ?? ""}</p>;
}

const idRows = (...ids: string[]): Row[] => ids.map((id) => ({ id }));
const rawRows = (...ids: string[]): Row[] => ids.map((id) => ({ id, stage: "raw" }));
const textOf = (testId: string) => screen.getByTestId(testId).textContent;

describe("useRowDecoration after a failed refresh", () => {
  const decoratedAs = (stage: string): QueryResult => ({
    isSuccess: true,
    data: { rows: ["a", "b"].map((id) => ({ id, stage })) },
  });
  const networkError = failure({ code: "network_error", httpStatus: 0 });
  const accessDenied = failure({ code: "access_denied", httpStatus: 403 });

  /** Rows decorated as "kept"; `refresh` is the next list answer and what the server says to it. */
  async function mountKept(ids: string[], retainedAnswers?: number) {
    let answer = decoratedAs("kept");
    const dispatcher = createMockDispatcher({ query: async () => answer });
    const tree = (rows: readonly Row[]) => (
      <DispatcherProvider dispatcher={dispatcher} retainedAnswers={retainedAnswers}>
        <Stages rows={rows} />
        <RequestError rows={rows} />
      </DispatcherProvider>
    );
    const view = render(tree(rawRows(...ids)));
    await waitFor(() => expect(textOf("stages")).toBe(ids.map(() => "kept").join(",")));
    return (nextAnswer: QueryResult, nextIds = ids) => {
      answer = nextAnswer;
      view.rerender(tree(rawRows(...nextIds)));
    };
  }

  test.each([
    ["network_error", networkError, "kept"],
    ["access_denied", accessDenied, "raw"],
  ])("%s", async (code, error, shown) => {
    const refresh = await mountKept(["a"]);
    refresh(error);
    await waitFor(() => expect(textOf("error")).toBe(code));
    expect(textOf("stages")).toBe(shown);
  });

  test("a server error followed by the identical answer shows the decoration again", async () => {
    const refresh = await mountKept(["a"], 5);
    refresh(failure({ code: "internal_error" }));
    await waitFor(() => expect(textOf("error")).toBe("internal_error"));
    refresh(decoratedAs("kept"));
    await waitFor(() => expect(textOf("error")).toBe(""));
    expect(textOf("stages")).toBe("kept");
  });

  test("after a network error the next list answer with the same ids asks again", async () => {
    const refresh = await mountKept(["a"]);
    refresh(networkError);
    await waitFor(() => expect(textOf("error")).toBe("network_error"));
    refresh(decoratedAs("v2"));
    await waitFor(() => expect(textOf("stages")).toBe("v2"));
  });

  test("a refused decoration is not shown again after a later network error", async () => {
    const refresh = await mountKept(["a", "b"]);
    refresh(accessDenied);
    await waitFor(() => expect(textOf("error")).toBe("access_denied"));
    refresh(networkError, ["b"]);
    await waitFor(() => expect(textOf("error")).toBe("network_error"));
    expect(textOf("stages")).toBe("raw");
  });
});

describe("useRowDecoration call count", () => {
  /** The server decorates row `a` in call 1 as "a1"; `asked` holds the ids of every call. */
  function mountCounted(rows: readonly Row[], leavesOut?: (id: string, call: number) => boolean) {
    const asked: string[][] = [];
    const dispatcher = createMockDispatcher({
      query: async (_type, payload) => {
        const { ids } = payload as { ids: string[] };
        const call = asked.push(ids);
        const decorated = ids.filter((id) => leavesOut?.(id, call) !== true);
        const answer = decorated.map((id) => ({ id, stage: `${id}${call}` }));
        return { isSuccess: true, data: { rows: answer } };
      },
    });
    const tree = (props: HostProps) => (
      <DispatcherProvider dispatcher={dispatcher}>
        <Stages {...props} />
      </DispatcherProvider>
    );
    const view = render(tree({ rows }));
    return { asked, show: (props: HostProps) => view.rerender(tree(props)) };
  }

  const fiftyIds = Array.from({ length: 50 }, (_, index) => `r${index}`);

  test("a new list answer with the same ids refetches once, all ids", async () => {
    const { asked, show } = mountCounted(idRows("a", "b"));
    await waitFor(() => expect(textOf("stages")).toBe("a1,b1"));
    show({ rows: idRows("a", "b") });
    await waitFor(() => expect(textOf("stages")).toBe("a2,b2"));
    expect(asked).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
  });

  test("after a swap of one row of fifty only that id is asked for again", async () => {
    const fifty = idRows(...fiftyIds);
    const { asked, show } = mountCounted(fifty);
    await waitFor(() => expect(asked).toEqual([fiftyIds]));
    // Same answer (same token), same row objects except r7, which a live swap replaced.
    show({ rows: fifty.map((row) => (row["id"] === "r7" ? { id: "r7" } : row)), token: fifty });
    await waitFor(() => expect(asked).toEqual([fiftyIds, ["r7"]]));
  });

  test("an identical complete answer of 50 rows asks for all 50 ids again", async () => {
    const fifty = idRows(...fiftyIds);
    const { asked, show } = mountCounted(fifty);
    await waitFor(() => expect(asked).toHaveLength(1));
    // A new answer array holding the very same row objects, as structural sharing delivers it.
    show({ rows: [...fifty] });
    await waitFor(() => expect(asked).toEqual([fiftyIds, fiftyIds]));
  });

  test("an appended page sends only the new ids and keeps the earlier decoration", async () => {
    const { asked, show } = mountCounted(idRows("a"));
    await waitFor(() => expect(textOf("stages")).toBe("a1"));
    show({ rows: idRows("a", "b") });
    await waitFor(() => expect(textOf("stages")).toBe("a1,b2"));
    expect(asked).toEqual([["a"], ["b"]]);
  });

  test("a resetKey change sends every id again and drops the earlier decoration", async () => {
    const { asked, show } = mountCounted(idRows("a", "b"));
    await waitFor(() => expect(textOf("stages")).toBe("a1,b1"));
    show({ rows: idRows("a", "b"), resetKey: "k2" });
    await waitFor(() => expect(textOf("stages")).toBe("a2,b2"));
    expect(asked).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
  });

  test("a refetch of loaded pages asks in batches of the first page and drops removed decoration", async () => {
    const { asked, show } = mountCounted(idRows("a", "b"), (id, call) => id === "d" && call > 2);
    await waitFor(() => expect(textOf("stages")).toBe("a1,b1"));
    show({ rows: idRows("a", "b", "c", "d") });
    await waitFor(() => expect(textOf("stages")).toBe("a1,b1,c2,d2"));
    show({ rows: idRows("a", "b", "c", "d") });
    await waitFor(() => expect(textOf("stages")).toBe("a3,b3,c4,undefined"));
    expect(asked).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  test("an empty page sends no decoration call", async () => {
    const { asked } = mountCounted([]);
    await Promise.resolve();
    expect(asked).toHaveLength(0);
  });
});
