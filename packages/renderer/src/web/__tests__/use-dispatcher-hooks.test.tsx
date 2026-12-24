// useQuery, useMutation and useForm against the dispatcher from the context.
import { describe, expect, mock, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import type { ReactNode } from "react";
import * as z from "zod";
import { DispatcherProvider, useForm, useMutation, useQuery } from "../../index.ts";
import { failure, liveEvents } from "./_kumiko-screen-helpers.tsx";
import {
  act,
  createMockDispatcher,
  type MockDispatcherOptions,
  type MockQueryHandler,
  type MockWriteHandler,
  renderHook,
  waitFor,
} from "./test-utils.tsx";

const mountHook = <Result,>(
  hook: () => Result,
  server: MockDispatcherOptions,
  frame = (view: ReactNode): ReactNode => view,
) =>
  renderHook(hook, {
    wrapper: ({ children }) => (
      <DispatcherProvider dispatcher={createMockDispatcher(server)}>
        {frame(children)}
      </DispatcherProvider>
    ),
  }).result;

describe("useQuery", () => {
  /** Answers each query with the number of queries so far. */
  const counting = () => {
    let count = 0;
    return mock<MockQueryHandler>(async () => ({ isSuccess: true, data: [++count] }));
  };

  test("loads on mount, refetch replaces the data", async () => {
    const query = counting();
    const hook = mountHook(() => useQuery("task:list", {}), { query });
    expect(hook.current).toMatchObject({ loading: true, data: null });

    await waitFor(() => expect(hook.current.loading).toBe(false));
    expect(hook.current).toMatchObject({ data: [1], error: null });
    expect(query).toHaveBeenCalledTimes(1);

    await act(() => hook.current.refetch());
    expect(hook.current.data).toEqual([2]);
  });

  test("a server error is in `error`, data stays null", async () => {
    const query = async () => failure({ code: "not_found", httpStatus: 404 });
    const hook = mountHook(() => useQuery("task:list", {}), { query });
    await waitFor(() => expect(hook.current.loading).toBe(false));
    expect(hook.current.data).toBeNull();
    expect(hook.current.error?.code).toBe("not_found");
  });

  test("enabled: false queries only on refetch", async () => {
    const query = counting();
    const hook = mountHook(() => useQuery("task:list", {}, { enabled: false }), { query });
    await waitFor(() => expect(hook.current.loading).toBe(false));
    expect(query).not.toHaveBeenCalled();
    expect(hook.current.data).toBeNull();

    await act(() => hook.current.refetch());
    expect(hook.current.data).toEqual([1]);
  });

  const mountLive = async (live: boolean) => {
    const events = liveEvents();
    const query = counting();
    const list = () => useQuery("tasks:query:task:list", {}, { live });
    const hook = mountHook(list, { query }, events.frame);
    await waitFor(() => expect(hook.current.data).toEqual([1]));
    return { hook, query, emit: events.emit };
  };

  test("live: an event of the query's entity loads again", async () => {
    const { hook, emit } = await mountLive(true);
    act(() => emit("task"));
    await waitFor(() => expect(hook.current.data).toEqual([2]));
  });

  test.each([
    ["live: false ignores an event of its entity", false, "task"],
    ["live: true ignores an event of another entity", true, "note"],
  ])("%s", async (_name, live, entity) => {
    const { hook, query, emit } = await mountLive(live);
    act(() => emit(entity));
    // Window for an unwanted second query.
    await sleep(50);
    expect(hook.current.data).toEqual([1]);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("useMutation", () => {
  /** Each write answers with its payload once the test releases it. */
  const mountHeld = () => {
    const releases: (() => void)[] = [];
    const write: MockWriteHandler = async (_type, payload) => {
      await new Promise<void>((resolve) => {
        releases.push(resolve);
      });
      return { isSuccess: true, data: payload };
    };
    const hook = mountHook(() => useMutation("row:update"), { write });
    const answer = (index: number) => act(async () => releases[index]?.());
    return { hook, answer };
  };

  // Row actions share one instance: a late answer must not replace a newer one.
  test("the state belongs to the call started last, not to the one answered last", async () => {
    const { hook, answer } = mountHeld();
    act(() => void hook.current.mutate({ id: "row-1" }));
    act(() => void hook.current.mutate({ id: "row-2" }));
    expect(hook.current.pending).toBe(true);

    await answer(1);
    expect(hook.current).toMatchObject({ data: { id: "row-2" }, pending: false });
    await answer(0);
    expect(hook.current).toMatchObject({ data: { id: "row-2" }, pending: false });
  });

  test("reset() drops the late answer of a running call", async () => {
    const { hook, answer } = mountHeld();
    act(() => void hook.current.mutate({ id: "x" }));
    act(() => hook.current.reset());
    await answer(0);
    expect(hook.current).toMatchObject({ data: null, pending: false });
  });
});

describe("useForm", () => {
  type Values = { title: string; count?: number };
  type Options = Parameters<typeof useForm<Values>>[0];

  const mountForm = (options: Partial<Options> = {}) => {
    const write = mock<MockWriteHandler>(async () => ({ isSuccess: true, data: { id: "123" } }));
    const initial = { title: "", count: 0 };
    const form = mountHook(
      () => useForm<Values>({ initial, submit: { type: "x:create" }, ...options }),
      { write },
    );
    return { form, write };
  };

  test("the snapshot follows setField", () => {
    const { form } = mountForm();
    expect(form.current.snapshot).toMatchObject({ values: { title: "" }, isDirty: false });
    act(() => form.current.controller.setField("title", "hello"));
    const changed = { values: { title: "hello" }, isDirty: true, changes: { title: "hello" } };
    expect(form.current.snapshot).toMatchObject(changed);
  });

  test("submit writes through the dispatcher of the context", async () => {
    const { form, write } = mountForm();
    act(() => form.current.controller.setField("title", "new"));
    const result = await act(() => form.current.controller.submit());
    expect(write.mock.calls.map(([type]) => type)).toEqual(["x:create"]);
    expect(result).toMatchObject({ isSuccess: true });
  });

  test("a dispatcher given to submit wins over the context", async () => {
    const own = mock<MockWriteHandler>(async () => ({ isSuccess: true, data: {} }));
    const dispatcher = createMockDispatcher({ write: own });
    const { form, write } = mountForm({ submit: { type: "x:create", dispatcher } });
    act(() => form.current.controller.setField("title", "changed"));
    await act(() => form.current.controller.submit());
    expect(own).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });

  test("a schema error blocks submit before any write", async () => {
    const schema = z.object({ title: z.string().min(1), count: z.number().optional() });
    const { form, write } = mountForm({ schema });
    const result = await act(() => form.current.controller.submit());
    expect(write).not.toHaveBeenCalled();
    expect(result).toMatchObject({ validationBlocked: true });
    expect(Object.keys(form.current.snapshot.errors)).toEqual(["title"]);
  });
});
