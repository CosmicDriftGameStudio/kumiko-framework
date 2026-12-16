import { describe, expect, mock, test } from "bun:test";
import * as z from "zod";
import { createMockDispatcher } from "../../../testing.ts";
import type { WriteResult } from "../../dispatcher/index.ts";
import { createFormController } from "../form-controller.ts";

describe("createFormController — core state machine", () => {
  test("initial state: values === initial, no changes, not dirty, no errors", () => {
    const form = createFormController({ initial: { title: "hello", count: 3 } });
    const snap = form.getSnapshot();

    expect(snap.values).toEqual({ title: "hello", count: 3 });
    expect(snap.initial).toEqual({ title: "hello", count: 3 });
    expect(snap.changes).toEqual({});
    expect(snap.isDirty).toBe(false);
    expect(snap.isUnchanged).toBe(true);
    expect(snap.errors).toEqual({});
  });

  test("setField: tracks the single-field change and flips isDirty", () => {
    const form = createFormController({ initial: { title: "hello", count: 3 } });

    form.setField("title", "world");
    const snap = form.getSnapshot();

    expect(snap.values.title).toBe("world");
    expect(snap.values.count).toBe(3);
    expect(snap.initial.title).toBe("hello"); // baseline unchanged
    expect(snap.changes).toEqual({ title: "world" });
    expect(snap.isDirty).toBe(true);
    expect(snap.isUnchanged).toBe(false);
  });

  test("setField to same value is a no-op: no new snapshot, no listener fires", () => {
    const form = createFormController({ initial: { title: "hello" } });
    const before = form.getSnapshot();
    const listener = mock();
    form.subscribe(listener);

    form.setField("title", "hello");

    expect(form.getSnapshot()).toBe(before); // identity preserved
    expect(listener).not.toHaveBeenCalled();
  });

  test("typing back to the initial value clears the change from `changes`", () => {
    const form = createFormController({ initial: { title: "hello" } });

    form.setField("title", "world");
    expect(form.getSnapshot().changes).toEqual({ title: "world" });

    form.setField("title", "hello");
    const snap = form.getSnapshot();
    expect(snap.changes).toEqual({});
    expect(snap.isDirty).toBe(false);
  });

  test("setValues: bulk update fires one notify, one snapshot rebuild", () => {
    const form = createFormController({ initial: { a: 1, b: 2, c: 3 } });
    const listener = mock();
    form.subscribe(listener);

    form.setValues({ a: 10, b: 20 });

    expect(form.getSnapshot().changes).toEqual({ a: 10, b: 20 });
    expect(listener).toHaveBeenCalledTimes(1); // not 2
  });

  test("setValues with no effective changes is a no-op", () => {
    const form = createFormController({ initial: { a: 1, b: 2 } });
    const before = form.getSnapshot();
    const listener = mock();
    form.subscribe(listener);

    form.setValues({ a: 1 });

    expect(form.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });

  test("subscribe/unsubscribe: listener stops firing after unsubscribe", () => {
    const form = createFormController({ initial: { title: "hello" } });
    const listener = mock();
    const unsubscribe = form.subscribe(listener);

    form.setField("title", "world");
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    form.setField("title", "again");
    expect(listener).toHaveBeenCalledTimes(1); // still 1
  });

  test("getSnapshot returns stable reference between mutators", () => {
    const form = createFormController({ initial: { title: "hello" } });

    const a = form.getSnapshot();
    const b = form.getSnapshot();
    expect(a).toBe(b); // identity compare — required for useSyncExternalStore

    form.setField("title", "world");
    const c = form.getSnapshot();
    expect(c).not.toBe(a); // mutation produced a new snapshot
  });

  test("snapshot is frozen — mutating it throws in strict mode", () => {
    const form = createFormController({ initial: { title: "hello" } });
    const snap = form.getSnapshot();

    expect(() => {
      (snap as unknown as { values: unknown }).values = {};
    }).toThrow();
  });

  test("reset: restores values to initial and clears errors", () => {
    const form = createFormController({ initial: { title: "hello", count: 3 } });
    form.setField("title", "world");
    form.setErrors({ title: [{ path: "title", code: "bad", i18nKey: "x" }] });

    form.reset();
    const snap = form.getSnapshot();

    expect(snap.values).toEqual({ title: "hello", count: 3 });
    expect(snap.isDirty).toBe(false);
    expect(snap.errors).toEqual({});
  });

  test("reset is a no-op when already clean and error-free", () => {
    const form = createFormController({ initial: { title: "hello" } });
    const before = form.getSnapshot();
    const listener = mock();
    form.subscribe(listener);

    form.reset();

    expect(form.getSnapshot()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });

  test("rebaseFields: only the given fields join the baseline, other changes stay dirty", () => {
    const form = createFormController({ initial: { title: "a", note: "b" } });
    form.setField("title", "a2");
    form.setField("note", "b2");

    form.rebaseFields(["title"]);
    const snap = form.getSnapshot();

    expect(snap.initial).toEqual({ title: "a2", note: "b" });
    expect(snap.changes).toEqual({ note: "b2" });
    expect(snap.isDirty).toBe(true);
  });

  test("seedField: baseline and value move together, the form stays clean", () => {
    const form = createFormController({ initial: { title: "a", model: "" } });
    form.seedField("model", "m1");
    const snap = form.getSnapshot();

    expect(snap.values.model).toBe("m1");
    expect(snap.initial.model).toBe("m1");
    expect(snap.changes).toEqual({});
    expect(snap.isDirty).toBe(false);
  });

  test("seedField: no-op once the field was touched", () => {
    const form = createFormController({ initial: { model: "" } });
    form.setField("model", "mine");
    form.seedField("model", "m1");
    const snap = form.getSnapshot();

    expect(snap.values.model).toBe("mine");
    expect(snap.initial.model).toBe("");
    expect(snap.changes).toEqual({ model: "mine" });
  });

  test("rebase: current values become the new baseline, changes collapse to {}", () => {
    const form = createFormController({ initial: { title: "hello" } });
    form.setField("title", "world");
    expect(form.getSnapshot().changes).toEqual({ title: "world" });

    form.rebase();
    const snap = form.getSnapshot();

    expect(snap.values.title).toBe("world");
    expect(snap.initial.title).toBe("world"); // baseline updated
    expect(snap.changes).toEqual({});
    expect(snap.isDirty).toBe(false);
  });

  test("setErrors + clearErrors(path): targeted removal leaves other errors alone", () => {
    const form = createFormController({ initial: { a: "", b: "" } });
    form.setErrors({
      a: [{ path: "a", code: "required", i18nKey: "x" }],
      b: [{ path: "b", code: "required", i18nKey: "x" }],
    });

    form.clearErrors("a");
    const snap = form.getSnapshot();

    expect(snap.errors["a"]).toBeUndefined();
    expect(snap.errors["b"]).toBeDefined();
  });

  test("clearErrors() without path wipes everything", () => {
    const form = createFormController({ initial: { a: "" } });
    form.setErrors({ a: [{ path: "a", code: "required", i18nKey: "x" }] });

    form.clearErrors();

    expect(form.getSnapshot().errors).toEqual({});
  });

  test("mutating the input object after create does not bleed into controller state", () => {
    const initial = { title: "hello" };
    const form = createFormController({ initial });

    initial.title = "mutated-from-outside";

    expect(form.getSnapshot().initial.title).toBe("hello");
    expect(form.getSnapshot().values.title).toBe("hello");
  });

  test("deleted field via setValues({ key: undefined }) still counts as a change", () => {
    // Covers the both-sides iteration in valuesDiff — a field cleared from
    // the current values still diverges from initial and shows up in changes.
    const form = createFormController({ initial: { title: "hello" } });
    form.setValues({ title: undefined });

    const snap = form.getSnapshot();
    expect(snap.isDirty).toBe(true);
    expect("title" in snap.changes).toBe(true);
    expect(snap.changes["title"]).toBeUndefined();
  });
});

describe("validate() scoping", () => {
  const schema = z.object({ step1: z.string().min(1), step2: z.string().min(1) });

  test("a clean scoped validate() doesn't wipe an out-of-scope field's existing errors", () => {
    const form = createFormController({ initial: { step1: "", step2: "filled" }, schema });

    // Unscoped run (e.g. submit) surfaces errors on both fields.
    expect(form.validate()).toBe(false);
    expect(form.getSnapshot().errors["step1"]).toBeDefined();

    // step2 is now fixed; a scoped validate() for step2 alone must not
    // clear step1's still-outstanding error.
    form.setField("step2", "filled");
    expect(form.validate(["step2"])).toBe(true);
    const snap = form.getSnapshot();
    expect(snap.errors["step2"]).toBeUndefined();
    expect(snap.errors["step1"]).toBeDefined();
  });

  test("a failing scoped validate() doesn't overwrite an out-of-scope field's existing errors", () => {
    const form = createFormController({ initial: { step1: "", step2: "" }, schema });

    expect(form.validate()).toBe(false);
    expect(form.getSnapshot().errors["step1"]).toBeDefined();
    expect(form.getSnapshot().errors["step2"]).toBeDefined();

    // Re-running validate scoped to step1 only (still empty) must refresh
    // step1's error without touching step2's independently-set error.
    expect(form.validate(["step1"])).toBe(false);
    const snap = form.getSnapshot();
    expect(snap.errors["step1"]).toBeDefined();
    expect(snap.errors["step2"]).toBeDefined();
  });
});

describe("createFormController: adoptServerValues", () => {
  const money = (amount: number) => ({ amount, currency: "EUR" });

  test("a field only they changed takes their value and baseline", async () => {
    const form = createFormController({ initial: { title: "a", note: "n" } });
    const result = await form.adoptServerValues({ title: "b", note: "n" });
    expect(result).toEqual({ adopted: ["title"], conflicts: {}, settled: [], wasDirty: false });
    expect(form.getSnapshot().values.title).toBe("b");
    expect(form.getSnapshot().isDirty).toBe(false);
  });

  test("my edit survives, their other field arrives, and the baseline moves", async () => {
    const form = createFormController({ initial: { title: "a", note: "n" } });
    form.setField("note", "mine");
    const result = await form.adoptServerValues({ title: "b", note: "n" });
    expect(result.adopted).toEqual(["title"]);
    expect(result.wasDirty).toBe(true);
    expect(form.getSnapshot().values).toEqual({ title: "b", note: "mine" });
    expect(form.getSnapshot().changes).toEqual({ note: "mine" });
  });

  test("both changed the same value: no conflict, baseline follows", async () => {
    const form = createFormController({ initial: { title: "a" } });
    form.setField("title", "b");
    const result = await form.adoptServerValues({ title: "b" });
    expect(result.conflicts).toEqual({});
    expect(result.adopted).toEqual([]);
    expect(form.getSnapshot().isDirty).toBe(false);
  });

  test("a later server value equal to mine reports the field as settled", async () => {
    const form = createFormController({ initial: { title: "a" } });
    form.setField("title", "mine");
    await form.adoptServerValues({ title: "theirs" });
    const result = await form.adoptServerValues({ title: "mine" });
    expect(result.settled).toEqual(["title"]);
    expect(result.conflicts).toEqual({});
    expect(form.getSnapshot().isDirty).toBe(false);
  });

  test("both changed differently: mine stays, theirs is reported, baseline follows", async () => {
    const form = createFormController({ initial: { title: "a" } });
    form.setField("title", "mine");
    const result = await form.adoptServerValues({ title: "theirs" });
    expect(result.conflicts).toEqual({ title: "theirs" });
    expect(form.getSnapshot().values.title).toBe("mine");
    expect(form.getSnapshot().changes).toEqual({ title: "mine" });
  });

  test("objects compare by content: a fresh but equal money value changes nothing", async () => {
    const form = createFormController({ initial: { price: money(5) } });
    const result = await form.adoptServerValues({ price: money(5) });
    expect(result).toEqual({ adopted: [], settled: [], conflicts: {}, wasDirty: false });
  });

  test("a different money value is a real change", async () => {
    const form = createFormController({ initial: { price: money(5) } });
    form.setField("price", money(7));
    const result = await form.adoptServerValues({ price: money(9) });
    expect(result.conflicts).toEqual({ price: money(9) });
  });

  test("a save in flight settles before the merge runs", async () => {
    let release: (value: WriteResult) => void = () => undefined;
    const dispatcher = createMockDispatcher({
      write: () =>
        new Promise<WriteResult>((resolve) => {
          release = resolve;
        }),
    });
    const form = createFormController({
      initial: { title: "a" },
      submit: { dispatcher, type: "app:write:task:update" },
    });
    form.setField("title", "mine");
    const saving = form.submit();
    const merged = form.adoptServerValues({ title: "mine" });
    expect(form.getSnapshot().initial.title).toBe("a");
    release({ isSuccess: true, data: {} } as WriteResult);
    await saving;
    const result = await merged;
    expect(result.wasDirty).toBe(false);
    expect(form.getSnapshot().values.title).toBe("mine");
  });
});
