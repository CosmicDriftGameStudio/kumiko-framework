import { afterEach, describe, expect, jest, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import {
  defaultEnText,
  editScreen,
  failure,
  liveEvents,
  mountTasks,
  taskEdit,
} from "./_kumiko-screen-helpers.tsx";
import { act, cleanup, fireEvent, inputOf, screen, taskEntity, typeInto } from "./test-utils.tsx";

afterEach(() => {
  jest.useRealTimers();
  cleanup();
});

const alpha = { id: "task-1", version: 1, title: "Alpha", count: 1, done: false };

const stale = failure({ code: "version_conflict", httpStatus: 409 });

type EditorOptions = {
  readonly definition?: EntityEditScreenDefinition;
  readonly entity?: EntityDefinition;
  readonly record?: object;
  /** So many writes are refused as stale first. */
  readonly staleWrites?: number;
};

async function openEditor(options: EditorOptions = {}) {
  let staleLeft = options.staleWrites ?? 0;
  let detail: () => unknown = () => options.record ?? alpha;
  const live = liveEvents();
  jest.useFakeTimers();
  const { writes, queries } = mountTasks(options.definition ?? editScreen, {
    entityId: "task-1",
    entity: options.entity,
    frame: live.frame,
    answers: {
      "tasks:query:task:detail": () => detail(),
      // The query for the tenant's currency never answers.
      "config:query:values": () => new Promise(() => {}),
    },
    write: () => {
      staleLeft -= 1;
      return staleLeft >= 0 ? stale : { isSuccess: true, data: { id: "task-1" } };
    },
  });
  const flush = async () => {
    for (let round = 0; round < 6; round += 1) await act(async () => {});
  };
  await flush();

  const answerWith = (next: () => unknown) => {
    detail = next;
  };
  // The signal arrives, the coalescing window passes, the refetch lands.
  const signal = async (id = "task-1") => {
    live.emit("task", { id });
    await act(async () => {
      jest.advanceTimersByTime(LIVE_REFETCH_COALESCE_MS);
    });
    await flush();
  };
  return {
    writes,
    queries,
    flush,
    answerWith,
    signal,
    colleagueSaves: async (changes: object) => {
      const saved = { ...alpha, version: 2, ...changes };
      answerWith(() => saved);
      await signal();
    },
    save: async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
      await flush();
    },
  };
}

const live = (part: string) => screen.queryByTestId(`render-edit-live-${part}`);
const press = (part: string) => fireEvent.click(screen.getByTestId(`render-edit-live-${part}`));
const formError = () => screen.queryByTestId("render-edit-form-error");

describe("entityEdit update: a colleague saves while the form is open", () => {
  test("a clean form takes the new value silently, same input element, no notice", async () => {
    const editor = await openEditor();
    const before = inputOf("title");
    await editor.colleagueSaves({ title: "Beta" });
    expect(inputOf("title")).toBe(before);
    expect(before.value).toBe("Beta");
    expect(live("notice")).toBeNull();
  });

  test("a signal for another record does not refetch", async () => {
    const editor = await openEditor();
    const before = editor.queries.length;
    await editor.signal("task-2");
    expect(editor.queries).toHaveLength(before);
  });

  test("a field only the colleague changed arrives, my typing stays, the notice names the field", async () => {
    const editor = await openEditor();
    typeInto("count", "5");
    await editor.colleagueSaves({ title: "Beta" });
    expect(inputOf("title").value).toBe("Beta");
    expect(inputOf("count").value).toBe("5");
    const notice = screen.getByTestId("render-edit-live-notice");
    expect(notice.textContent).toContain("Changed in the meantime");
    expect(notice.textContent).toContain("title (Alpha → Beta)");
    expect(notice.getAttribute("role")).toBe("status");
    // Pinned right above the action bar, outside the scrolling part: in view on a phone too.
    const actionBar = notice.parentElement?.nextElementSibling;
    expect(actionBar?.contains(screen.getByTestId("render-edit-submit"))).toBe(true);
    expect(live("taken-title")?.textContent).toBe("updated");
    expect(live("taken-count")).toBeNull();
    press("dismiss");
    expect(live("notice")).toBeNull();
    expect(live("taken-title")).toBeNull();
  });

  test("a colleague emptying a tenant-currency price does not take the form and my input away", async () => {
    const price = { type: "money", currency: { kind: "tenant" } };
    const editor = await openEditor({
      entity: { fields: { ...taskEntity.fields, price } } as unknown as EntityDefinition,
      definition: taskEdit({ layout: { sections: [{ title: "x", fields: ["count", "price"] }] } }),
      record: { ...alpha, price: { amount: 100, currency: "GBP" } },
    });
    typeInto("count", "5");
    const typed = inputOf("count");
    await editor.colleagueSaves({ price: null });
    expect(inputOf("count")).toBe(typed);
    expect(typed.value).toBe("5");
  });
});

describe("entityEdit update: both changed the same field", () => {
  async function openConflict() {
    const editor = await openEditor();
    typeInto("title", "Mine");
    await editor.colleagueSaves({ title: "Beta" });
    expect(live("theirs-title")?.textContent).toContain("Beta");
    expect(inputOf("title").value).toBe("Mine");
    return editor;
  }

  test("saving waits for the choice; keeping mine saves it on their version", async () => {
    const editor = await openConflict();
    await editor.save();
    expect(editor.writes).toEqual([]);
    expect(live("refused")?.textContent).toContain("Please choose first which value applies");
    expect(document.activeElement).toBe(live("take-title"));

    press("keep-title");
    expect(live("mine-title")?.textContent).toBe("Your value applies when you save.");
    await editor.save();
    expect(editor.writes.map((write) => write.payload)).toEqual([
      { id: "task-1", version: 2, changes: { title: "Mine" } },
    ]);
  });

  test("dismissing the refused-save notice hides it while the conflict choice stays", async () => {
    const editor = await openConflict();
    await editor.save();
    expect(live("refused")).not.toBeNull();
    press("dismiss");
    expect(live("refused")).toBeNull();
    expect(live("take-title")?.textContent).toContain("Beta");
  });

  test("taking their value sets the field and ends the choice", async () => {
    await openConflict();
    press("take-title");
    expect(inputOf("title").value).toBe("Beta");
    expect(live("theirs-title")).toBeNull();
  });

  test("a server value that later equals mine settles the conflict", async () => {
    const editor = await openConflict();
    await editor.colleagueSaves({ version: 3, title: "Mine" });
    expect(live("theirs-title")).toBeNull();
    expect(inputOf("title").value).toBe("Mine");
  });

  test("a field that is no longer on screen keeps the colleague's value", async () => {
    const count = { field: "count", visible: { field: "title", eq: "Alpha" } } as const;
    const editor = await openEditor({
      definition: taskEdit({ layout: { sections: [{ title: "x", fields: ["title", count] }] } }),
    });
    typeInto("count", "5");
    typeInto("title", "Mine");
    expect(screen.queryByTestId("field-count")).toBeNull();
    await editor.colleagueSaves({ count: 9 });
    await editor.save();
    expect(editor.writes.map((write) => write.payload)).toEqual([
      { id: "task-1", version: 2, changes: { title: "Mine" } },
    ]);
  });
});

describe("entityEdit update: a save refused as stale", () => {
  async function openWithTypedCount(staleWrites: number) {
    const editor = await openEditor({ staleWrites });
    typeInto("count", "5");
    const versions = () => editor.writes.map(({ payload }) => payload).map(versionOf);
    return { ...editor, versions };
  }
  const versionOf = (payload: unknown) => (payload as { version: number }).version;
  const newVersion = () => ({ ...alpha, version: 2 });

  test("is repeated once with the new version when no field of this form changed", async () => {
    const editor = await openWithTypedCount(1);
    editor.answerWith(newVersion);
    await editor.save();
    expect(editor.versions()).toEqual([1, 2]);
    expect(formError()).toBeNull();
    expect(live("notice")).toBeNull();
  });

  test("is not repeated a third time; the normal error shows", async () => {
    const editor = await openWithTypedCount(9);
    editor.answerWith(newVersion);
    await editor.save();
    expect(editor.versions()).toEqual([1, 2]);
    expect(formError()?.textContent).toBeTruthy();
  });

  test("is not repeated when the refetch fails; the conflict error shows", async () => {
    const editor = await openWithTypedCount(1);
    editor.answerWith(() => failure({ code: "network_error", httpStatus: 0 }));
    await editor.save();
    expect(editor.versions()).toEqual([1]);
    expect(formError()?.textContent).toBeTruthy();
  });

  test("is not repeated when a field changed; the notice says nothing was saved yet", async () => {
    const editor = await openWithTypedCount(1);
    editor.answerWith(() => ({ ...newVersion(), title: "Beta" }));
    await editor.save();
    expect(editor.versions()).toEqual([1]);
    expect(live("notice")?.textContent).toContain("Not saved yet.");
  });

  test("waits for the newer answer when a live signal replaces its refetch", async () => {
    const editor = await openWithTypedCount(1);
    const held: ((record: object) => void)[] = [];
    editor.answerWith(() => new Promise((resolve) => held.push(resolve)));
    await editor.save();
    await editor.signal();
    expect(held).toHaveLength(2);

    held[0]?.(alpha);
    await editor.flush();
    expect(editor.versions()).toEqual([1]);
    held[1]?.(newVersion());
    await editor.flush();
    expect(editor.versions()).toEqual([1, 2]);
  });

  test("after a live merge is repeated at once; a later foreign change saves nothing", async () => {
    const editor = await openWithTypedCount(1);
    await editor.colleagueSaves({});
    // The refetch behind the refused save answers with the identical record.
    await editor.save();
    expect(editor.writes).toHaveLength(2);
    await editor.colleagueSaves({ version: 3 });
    expect(editor.writes).toHaveLength(2);
  });

  test("a save of my own after the failed repeat merges and repeats again", async () => {
    const editor = await openWithTypedCount(3);
    await editor.save();
    expect(editor.writes).toHaveLength(2);
    await editor.save();
    expect(editor.writes).toHaveLength(4);
  });
});

describe("entityEdit update: the record is gone or locked meanwhile", () => {
  test("deleted, with input: the form stays, saving is off, a banner says why", async () => {
    const editor = await openEditor();
    typeInto("title", "Mine");
    editor.answerWith(() => null);
    await editor.signal();
    expect(inputOf("title").value).toBe("Mine");
    expect(screen.getByTestId("entity-edit-record-deleted").textContent).toBe(
      defaultEnText("kumiko.form.live.deleted"),
    );
    const enabled = [...document.querySelectorAll("[data-testid=render-edit-submit]:enabled")];
    expect(enabled).toEqual([]);
  });

  test("deleted, on a clean form: the not-found state as before", async () => {
    const editor = await openEditor();
    editor.answerWith(() => null);
    await editor.signal();
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
  });

  test("locked, with input: values stay, a banner says why", async () => {
    const editor = await openEditor({
      entity: { ...taskEntity, lockedWhen: { field: "done", eq: true } },
    });
    typeInto("title", "Mine");
    await editor.colleagueSaves({ done: true });
    expect(screen.getByTestId("entity-edit-record-locked").textContent).toBe(
      defaultEnText("kumiko.form.live.locked"),
    );
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });
});
