import { afterEach, describe, expect, jest, test } from "bun:test";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import type { FeatureSchema, LiveEventSubscriber } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, LiveEventsProvider } from "../../index.ts";
import { schema as baseSchema, defaultEnText } from "./_kumiko-screen-helpers.tsx";
import { act, cleanup, fireEvent, makeDispatcher, render, screen } from "./test-utils.tsx";

afterEach(() => {
  jest.useRealTimers();
  cleanup();
});

type Record = {
  id: string;
  version: number;
  title: string;
  count: number;
  done: boolean;
  price?: { readonly amount: number; readonly currency: string } | null;
};

const base: Record = { id: "task-1", version: 1, title: "Alpha", count: 1, done: false };

function mountEditor(
  options: {
    readonly lockedWhenDone?: boolean;
    readonly staleWrites?: number;
    /** "count" is only on screen while the title is still "Alpha". */
    readonly countNeedsAlpha?: boolean;
    /** A price in the tenant's currency; the query for that currency never answers. */
    readonly tenantPrice?: Record["price"];
  } = {},
) {
  let staleLeft = options.staleWrites ?? 0;
  const withPrice = options.tenantPrice !== undefined;
  let current: Record | null = withPrice ? { ...base, price: options.tenantPrice } : base;
  const writes: { type: string; payload: unknown }[] = [];
  const listeners: ((id: string | undefined) => void)[] = [];
  const subscribe: LiveEventSubscriber = (entity, listener) => {
    const emit = (id: string | undefined): void =>
      listener({
        type: entity,
        data: {
          ...(id !== undefined && { id }),
          aggregateType: entity,
          eventType: "task.updated",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      });
    listeners.push(emit);
    return () => {};
  };
  let detailQueries = 0;
  let detailFailing = false;
  let detailHeld = false;
  const heldAnswers: (() => void)[] = [];
  const dispatcher = makeDispatcher({
    query: async (type) => {
      if (type === "config:query:values") return new Promise<never>(() => {});
      detailQueries += 1;
      if (detailFailing) {
        return {
          isSuccess: false,
          error: { code: "network_error", httpStatus: 0, i18nKey: "", message: "offline" },
        };
      }
      const answer = current;
      if (detailHeld) {
        return new Promise((resolve) => {
          heldAnswers.push(() => resolve({ isSuccess: true, data: answer }));
        });
      }
      return { isSuccess: true, data: answer };
    },
    write: async (type, payload) => {
      writes.push({ type, payload });
      if (staleLeft > 0) {
        staleLeft -= 1;
        return {
          isSuccess: false,
          error: {
            code: "version_conflict",
            httpStatus: 409,
            i18nKey: "errors.versionConflict",
            message: "stale",
          },
        };
      }
      return { isSuccess: true, data: { id: "task-1" } };
    },
  });
  const entity = {
    ...baseSchema.entities["task"],
    ...(options.lockedWhenDone === true && { lockedWhen: { field: "done", eq: true } }),
  } as FeatureSchema["entities"][string];
  if (withPrice) {
    Object.assign(entity, {
      fields: { ...entity.fields, price: { type: "money", currency: { kind: "tenant" } } },
    });
  }
  const count =
    options.countNeedsAlpha === true
      ? { field: "count", visible: { field: "title", eq: "Alpha" } }
      : "count";
  const schema: FeatureSchema = {
    ...baseSchema,
    entities: { task: entity },
    screens: baseSchema.screens.map((shown) =>
      shown.type === "entityEdit"
        ? {
            ...shown,
            layout: {
              sections: [{ fields: ["title", count, "done", ...(withPrice ? ["price"] : [])] }],
            },
          }
        : shown,
    ),
  };
  jest.useFakeTimers();
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <LiveEventsProvider value={subscribe}>
        <KumikoScreen schema={schema} qn="tasks:screen:task-edit" entityId="task-1" />
      </LiveEventsProvider>
    </DispatcherProvider>,
  );
  const flush = async (): Promise<void> => {
    for (let round = 0; round < 4; round += 1) await act(async () => {});
  };
  return {
    writes,
    flush,
    queries: () => detailQueries,
    failDetailQueries: () => {
      detailFailing = true;
    },
    // Later detail answers wait until `releaseHeldAnswer`, each carrying the record of its request.
    holdDetailAnswers: () => {
      detailHeld = true;
    },
    releaseHeldAnswer: async (index: number) => {
      await act(async () => {
        heldAnswers[index]?.();
      });
      for (let round = 0; round < 4; round += 1) await act(async () => {});
    },
    setRecord: (next: Record | null) => {
      current = next;
    },
    // A colleague saved: the signal arrives, the coalescing window passes, the refetch lands.
    signal: async (id: string | undefined = "task-1") => {
      for (const emit of listeners) emit(id);
      await act(async () => {
        jest.advanceTimersByTime(LIVE_REFETCH_COALESCE_MS);
      });
      await flush();
    },
  };
}

const input = (field: string): HTMLInputElement =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;

describe("entityEdit update: a colleague saves while the form is open", () => {
  test("a clean form takes the new value silently, same input element, no notice", async () => {
    const editor = mountEditor();
    await editor.flush();
    const before = input("title");
    editor.setRecord({ ...base, version: 2, title: "Beta" });
    await editor.signal();
    expect(input("title")).toBe(before);
    expect(input("title").value).toBe("Beta");
    expect(screen.queryByTestId("render-edit-live-notice")).toBeNull();
  });

  test("a signal for another record does not refetch", async () => {
    const editor = mountEditor();
    await editor.flush();
    const queries = editor.queries();
    await editor.signal("task-2");
    expect(editor.queries()).toBe(queries);
  });

  test("a field only the colleague changed arrives, my typing stays, the notice names the field", async () => {
    const editor = mountEditor();
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    editor.setRecord({ ...base, version: 2, title: "Beta" });
    await editor.signal();
    expect(input("title").value).toBe("Beta");
    expect(input("count").value).toBe("5");
    const notice = screen.getByTestId("render-edit-live-notice");
    expect(notice.textContent).toContain("Changed in the meantime");
    expect(notice.textContent).toContain("title");
    expect(notice.getAttribute("role")).toBe("status");
    // Pinned right above the action bar, outside the scrolling part: in view on a phone too.
    expect(
      notice.parentElement?.nextElementSibling?.contains(screen.getByTestId("render-edit-submit")),
    ).toBe(true);
    expect(notice.textContent).toContain("title (Alpha → Beta)");
    expect(screen.getByTestId("render-edit-live-taken-title").textContent).toBe("updated");
    expect(screen.queryByTestId("render-edit-live-taken-count")).toBeNull();
    fireEvent.click(screen.getByTestId("render-edit-live-dismiss"));
    expect(screen.queryByTestId("render-edit-live-notice")).toBeNull();
    expect(screen.queryByTestId("render-edit-live-taken-title")).toBeNull();
  });

  test("both changed the same field: mine stays, theirs is shown, saving waits for the choice", async () => {
    const editor = mountEditor();
    await editor.flush();
    fireEvent.change(input("title"), { target: { value: "Mine" } });
    editor.setRecord({ ...base, version: 2, title: "Beta" });
    await editor.signal();
    expect(input("title").value).toBe("Mine");
    expect(screen.getByTestId("render-edit-live-theirs-title").textContent).toContain("Beta");

    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes).toHaveLength(0);
    expect(screen.getByTestId("render-edit-live-refused").textContent).toContain(
      "Please choose first which value applies",
    );
    expect(document.activeElement).toBe(screen.getByTestId("render-edit-live-take-title"));

    fireEvent.click(screen.getByTestId("render-edit-live-keep-title"));
    expect(screen.getByTestId("render-edit-live-mine-title").textContent).toBe(
      "Your value applies when you save.",
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes).toHaveLength(1);
    expect(editor.writes[0]?.payload).toEqual({
      id: "task-1",
      version: 2,
      changes: { title: "Mine" },
    });
  });

  test("dismissing the refused-save notice hides it while the conflict choice stays", async () => {
    const editor = mountEditor();
    await editor.flush();
    fireEvent.change(input("title"), { target: { value: "Mine" } });
    editor.setRecord({ ...base, version: 2, title: "Beta" });
    await editor.signal();
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(screen.getByTestId("render-edit-live-refused").textContent).toContain(
      "Please choose first which value applies",
    );

    fireEvent.click(screen.getByTestId("render-edit-live-dismiss"));

    expect(screen.queryByTestId("render-edit-live-refused")).toBeNull();
    expect(screen.getByTestId("render-edit-live-take-title").textContent).toContain("Beta");
  });

  test("a stale save whose refetch changed no field of this form is repeated once with the new version", async () => {
    const editor = mountEditor({ staleWrites: 1 });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    editor.setRecord({ ...base, version: 2 });
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes.map((write) => (write.payload as { version: number }).version)).toEqual([
      1, 2,
    ]);
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    expect(screen.queryByTestId("render-edit-live-notice")).toBeNull();
  });

  test("when the repeated save is stale again, it is not repeated a third time and the normal error shows", async () => {
    const editor = mountEditor({ staleWrites: 9 });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    editor.setRecord({ ...base, version: 2 });
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes).toHaveLength(2);
    expect(screen.getByTestId("render-edit-form-error").textContent).not.toBe("");
  });

  test("a stale save whose refetch fails is not repeated and the conflict error shows", async () => {
    const editor = mountEditor({ staleWrites: 1 });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    editor.failDetailQueries();
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes).toHaveLength(1);
    expect(screen.getByTestId("render-edit-form-error").textContent).not.toBe("");
  });

  test("a live signal that replaces the refetch behind a stale save waits for the newer answer", async () => {
    const editor = mountEditor({ staleWrites: 1 });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    editor.holdDetailAnswers();
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes).toHaveLength(1);

    editor.setRecord({ ...base, version: 2 });
    await editor.signal();
    await editor.releaseHeldAnswer(0);
    expect(editor.writes).toHaveLength(1);
    await editor.releaseHeldAnswer(1);

    expect(editor.writes.map((write) => (write.payload as { version: number }).version)).toEqual([
      1, 2,
    ]);
  });

  test("a refused save after a live merge saves once at once; a later foreign change saves nothing", async () => {
    const editor = mountEditor({ staleWrites: 1 });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    editor.setRecord({ ...base, version: 2 });
    await editor.signal();
    // The refetch behind the refused save answers with the identical record.
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes).toHaveLength(2);
    editor.setRecord({ ...base, version: 3 });
    await editor.signal();
    await editor.flush();
    expect(editor.writes).toHaveLength(2);
  });

  test("a conflict field whose server value later equals mine is settled and saving is allowed", async () => {
    const editor = mountEditor();
    await editor.flush();
    fireEvent.change(input("title"), { target: { value: "Mine" } });
    editor.setRecord({ ...base, version: 2, title: "Beta" });
    await editor.signal();
    expect(screen.getByTestId("render-edit-live-theirs-title").textContent).toContain("Beta");
    editor.setRecord({ ...base, version: 3, title: "Mine" });
    await editor.signal();
    expect(screen.queryByTestId("render-edit-live-theirs-title")).toBeNull();
    expect(input("title").value).toBe("Mine");
  });

  test("a stale save that changed a field says nothing was saved yet and does not repeat", async () => {
    const editor = mountEditor({ staleWrites: 1 });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    editor.setRecord({ ...base, version: 2, title: "Beta" });
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes).toHaveLength(1);
    expect(screen.getByTestId("render-edit-live-notice").textContent).toContain("Not saved yet.");
  });

  test("a save of my own after the failed repeat merges and repeats again", async () => {
    const editor = mountEditor({ staleWrites: 3 });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    for (const expected of [2, 4]) {
      await act(async () => {
        fireEvent.click(screen.getByTestId("render-edit-submit"));
      });
      await editor.flush();
      expect(editor.writes).toHaveLength(expected);
    }
  });

  test("a field both changed that is no longer on screen keeps the colleague's value", async () => {
    const editor = mountEditor({ countNeedsAlpha: true });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    fireEvent.change(input("title"), { target: { value: "Mine" } });
    expect(screen.queryByTestId("field-count")).toBeNull();
    editor.setRecord({ ...base, version: 2, count: 9 });
    await editor.signal();
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
    });
    await editor.flush();
    expect(editor.writes).toHaveLength(1);
    expect(editor.writes[0]?.payload).toMatchObject({ version: 2, changes: { title: "Mine" } });
    expect(editor.writes[0]?.payload).not.toHaveProperty("changes.count");
  });

  test("a colleague emptying a tenant-currency price does not take the form and my input away", async () => {
    const editor = mountEditor({ tenantPrice: { amount: 100, currency: "GBP" } });
    await editor.flush();
    fireEvent.change(input("count"), { target: { value: "5" } });
    const typed = input("count");
    editor.setRecord({ ...base, version: 2, price: null });
    await editor.signal();
    expect(input("count")).toBe(typed);
    expect(input("count").value).toBe("5");
  });

  test("taking their value sets the field and ends the choice", async () => {
    const editor = mountEditor();
    await editor.flush();
    fireEvent.change(input("title"), { target: { value: "Mine" } });
    editor.setRecord({ ...base, version: 2, title: "Beta" });
    await editor.signal();
    fireEvent.click(screen.getByTestId("render-edit-live-take-title"));
    expect(input("title").value).toBe("Beta");
    expect(screen.queryByTestId("render-edit-live-theirs-title")).toBeNull();
  });

  test("deleted meanwhile with input: the form stays, saving is off, a banner says why", async () => {
    const editor = mountEditor();
    await editor.flush();
    fireEvent.change(input("title"), { target: { value: "Mine" } });
    editor.setRecord(null);
    await editor.signal();
    expect(input("title").value).toBe("Mine");
    expect(screen.getByTestId("entity-edit-record-deleted").textContent).toBe(
      defaultEnText("kumiko.form.live.deleted"),
    );
    const submit = screen.queryByTestId("render-edit-submit");
    expect(submit === null || (submit as HTMLButtonElement).disabled).toBe(true);
  });

  test("deleted meanwhile on a clean form: the not-found state as before", async () => {
    const editor = mountEditor();
    await editor.flush();
    editor.setRecord(null);
    await editor.signal();
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
  });

  test("locked meanwhile with input: values stay, a banner says why", async () => {
    const editor = mountEditor({ lockedWhenDone: true });
    await editor.flush();
    fireEvent.change(input("title"), { target: { value: "Mine" } });
    editor.setRecord({ ...base, version: 2, done: true });
    await editor.signal();
    expect(screen.getByTestId("entity-edit-record-locked").textContent).toBe(
      defaultEnText("kumiko.form.live.locked"),
    );
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });
});
