import { describe, expect, mock, test } from "bun:test";
import * as z from "zod";
import { createMockDispatcher, type MockWriteHandler } from "../../../testing.ts";
import type { Dispatcher, WriteResult } from "../../dispatcher/index.ts";
import { createFormController } from "../form-controller.ts";
import type { FormControllerOptions, FormValues } from "../types.ts";

type SubmitConfig<TValues extends FormValues> = NonNullable<
  FormControllerOptions<TValues, unknown>["submit"]
>;
type Setup<TValues extends FormValues> = Partial<SubmitConfig<TValues>> & {
  readonly schema?: z.ZodType;
  readonly response?: WriteResult;
};

// Fake dispatcher with an explicit spy on write() so assertions can inspect argv.
function makeDispatcher(response?: WriteResult) {
  const writeSpy = mock<MockWriteHandler>(
    async () => response ?? ({ isSuccess: true, data: { id: "srv-1" } } as WriteResult),
  );
  return { ...createMockDispatcher({ write: writeSpy }), writeSpy };
}

/** A form that submits `initial` as a task create unless the setup says otherwise. */
function taskForm<TValues extends FormValues>(
  initial: TValues,
  { schema, response, ...submit }: Setup<TValues> = {},
) {
  const disp = makeDispatcher(response);
  const form = createFormController<TValues>({
    initial,
    ...(schema && { schema }),
    submit: { dispatcher: disp, type: "app:write:task:create", ...submit },
  });
  return { disp, form, sent: (call = 0) => disp.writeSpy.mock.calls[call]?.[1] };
}

/** A dispatcher whose write stays in flight until `resolve` is called. */
function slowDispatcher(): { dispatcher: Dispatcher; resolve: () => void } {
  let release: ((result: WriteResult) => void) | undefined;
  const slow = new Promise<WriteResult>((r) => {
    release = r;
  });
  return {
    dispatcher: createMockDispatcher({ write: async () => slow }),
    resolve: () => release?.({ isSuccess: true, data: { id: "s1" } }),
  };
}

const tooSmall = (path: string) => ({
  path,
  code: "too_small",
  i18nKey: "errors.validation.too_small",
});

function serverRejects(...paths: string[]): WriteResult {
  return {
    isSuccess: false,
    error: {
      code: "validation_error",
      httpStatus: 400,
      i18nKey: "errors.validation",
      message: "Validation failed",
      details: { fields: paths.map(tooSmall) },
    },
  };
}

const titleMin3 = z.object({ title: z.string().min(3) });

describe("createFormController — submit()", () => {
  test("throws when called without a submit-config — no guessing the destination", async () => {
    const form = createFormController({ initial: { title: "hello" } });
    await expect(form.submit()).rejects.toThrow(/submit\(\) called without a `submit` config/);
  });

  const createWithoutDispatcher = { type: "app:write:task:create" };

  test("returns isSuccess:false when submit-config has no dispatcher — forgot the provider", async () => {
    const form = createFormController({
      initial: { title: "hello" },
      submit: createWithoutDispatcher,
    });

    const result = await form.submit();
    expect(result.validationBlocked).toBe(false);
    expect(result.isSuccess).toBe(false);
    if (result.isSuccess || result.validationBlocked) throw new Error("expected write failure");
    expect(result.error.message).toMatch(/submit\(\) called without a dispatcher/);
  });

  test("returns validationBlocked without a dispatcher when schema fails first", async () => {
    const form = createFormController({
      initial: { title: "" },
      schema: titleMin3,
      submit: createWithoutDispatcher,
    });
    expect((await form.submit()).validationBlocked).toBe(true);
  });

  test("returns isNoOp without a dispatcher when payloadMode changes is empty", async () => {
    const form = createFormController({
      initial: { title: "hello" },
      submit: { type: "app:write:task:update", payloadMode: "changes" },
    });

    const result = await form.submit();
    expect(result.validationBlocked).toBe(false);
    if (!result.validationBlocked) expect(result.isNoOp).toBe(true);
  });

  test("happy path: dispatches values, returns success, rebases form", async () => {
    const { disp, form } = taskForm({ title: "hello" });
    form.setField("title", "world");

    const result = await form.submit();

    expect(disp.writeSpy).toHaveBeenCalledWith(
      "app:write:task:create",
      { title: "world" },
      expect.anything(),
    );
    expect(result.isSuccess).toBe(true);
    if (result.isSuccess && !("validationBlocked" in result && result.validationBlocked)) {
      expect(result.data).toEqual({ id: "srv-1" });
    }
    const snap = form.getSnapshot();
    expect(snap.isDirty).toBe(false);
    expect(snap.initial.title).toBe("world");
    expect(snap.changes).toEqual({});
  });

  test("local validation failure short-circuits — no network call", async () => {
    const { disp, form } = taskForm({ title: "" }, { schema: titleMin3 });

    const result = await form.submit();

    expect(disp.writeSpy).not.toHaveBeenCalled();
    expect(result.validationBlocked).toBe(true);
    expect(result.isSuccess).toBe(false);
    expect(form.getSnapshot().errors["title"]).toBeDefined();
  });

  const titleAndNotes = z.object({ title: z.string().min(1), notes: z.string().min(1) });

  test("validateScope: an empty required field outside the scope does not block submit", async () => {
    // RenderEdit's `fields` filter hides fields the user has no way to fix.
    const { disp, form, sent } = taskForm(
      { title: "hello", notes: "" },
      { schema: titleAndNotes, validateScope: ["title"] },
    );

    const result = await form.submit();

    expect(result.validationBlocked).toBe(false);
    expect(disp.writeSpy).toHaveBeenCalledTimes(1);
    expect(sent()).toHaveProperty("title", "hello");
  });

  test("validateScope: an empty required field inside the scope still blocks submit", async () => {
    const { disp, form } = taskForm(
      { title: "", notes: "filled" },
      { schema: titleAndNotes, validateScope: ["title"] },
    );

    expect((await form.submit()).validationBlocked).toBe(true);
    expect(disp.writeSpy).not.toHaveBeenCalled();
    expect(form.getSnapshot().errors["title"]).toBeDefined();
  });

  test("server validation failure: field errors land on the form", async () => {
    const { form } = taskForm({ title: "hello" }, { response: serverRejects("title") });

    const result = await form.submit();

    expect(result.isSuccess).toBe(false);
    expect(result.validationBlocked).toBe(false);
    expect(form.getSnapshot().errors["title"]).toBeDefined();
    expect(form.getSnapshot().errors["title"]?.[0]?.code).toBe("too_small");
  });

  test("serverFieldPathPrefix is stripped from paths before mapping to form fields", async () => {
    const { form } = taskForm(
      { title: "hello", count: 1 },
      { response: serverRejects("changes.count", "title"), serverFieldPathPrefix: "changes." },
    );

    const result = await form.submit();

    expect(result.isSuccess).toBe(false);
    expect(form.getSnapshot().errors["count"]).toBeDefined();
    expect(form.getSnapshot().errors["title"]).toBeDefined();
    expect(form.getSnapshot().errors["changes.count"]).toBeUndefined();
    if (result.validationBlocked || result.isSuccess) throw new Error("expected a server failure");
    expect(result.error.details?.fields?.map((f) => f.path)).toEqual(["count", "title"]);
  });

  test("without serverFieldPathPrefix prefixed paths pass through unchanged", async () => {
    const { form } = taskForm(
      { title: "hello", count: 1 },
      { response: serverRejects("changes.count") },
    );

    expect((await form.submit()).isSuccess).toBe(false);
    expect(form.getSnapshot().errors["changes.count"]).toBeDefined();
  });

  test("non-validation server error: form state is left alone, error passes through", async () => {
    const response: WriteResult = {
      isSuccess: false,
      error: {
        code: "rate_limited",
        httpStatus: 429,
        i18nKey: "errors.rateLimited",
        message: "Too many requests",
      },
    };
    const { form } = taskForm({ title: "hello" }, { response });

    const result = await form.submit();

    expect(result.isSuccess).toBe(false);
    expect(form.getSnapshot().errors).toEqual({});
    if (!result.isSuccess && !("validationBlocked" in result && result.validationBlocked)) {
      expect(result.error.code).toBe("rate_limited");
    }
  });

  test("payloadMode: 'changes' — sends only the delta, skips dispatch when clean", async () => {
    const { disp, form } = taskForm(
      { title: "hello", count: 3 },
      { type: "app:write:task:update", payloadMode: "changes" },
    );

    const cleanResult = await form.submit();
    expect(disp.writeSpy).not.toHaveBeenCalled();
    expect(cleanResult.isSuccess).toBe(true);

    form.setField("title", "world");
    await form.submit();
    expect(disp.writeSpy).toHaveBeenCalledWith(
      "app:write:task:update",
      { title: "world" },
      expect.anything(),
    );
  });

  // The controlled inputs seed untouched fields with "" or a bare currency, which an `.optional()`
  // server schema rejects, so the key has to be gone and not sent as `undefined`. The comparison
  // is value-based: it has no concept of "touched".
  test.each<[string, FormValues, [string, unknown][], Setup<FormValues>, FormValues]>([
    [
      'strips an untouched optional field seeded with ""',
      { title: "hello", dueDate: "" },
      [],
      {},
      { title: "hello" },
    ],
    [
      'strips a field that was touched and returned to ""',
      { title: "hello", dueDate: "" },
      [
        ["dueDate", "x"],
        ["dueDate", ""],
      ],
      {},
      { title: "hello" },
    ],
    [
      'keeps an untouched "" with stripEmptySeeds: false',
      { title: "hello", dueDate: "" },
      [],
      { stripEmptySeeds: false },
      { title: "hello", dueDate: "" },
    ],
    [
      "keeps an explicitly cleared field that started non-empty",
      { note: "x" },
      [["note", ""]],
      {},
      { note: "" },
    ],
    [
      "drops an untouched currency-only money seed",
      { title: "hello", price: { currency: "EUR" } },
      [],
      {},
      { title: "hello" },
    ],
    [
      "keeps a money amount the user cleared from a stored value",
      { title: "hello", price: { amount: 500, currency: "EUR" } },
      [["price", { currency: "EUR" }]],
      {},
      { title: "hello", price: { currency: "EUR" } },
    ],
  ])("payloadMode: 'values' — %s", async (_name, initial, edits, setup, payload) => {
    const { disp, form, sent } = taskForm(initial, setup);
    for (const [field, value] of edits) form.setField(field, value);

    await form.submit();

    expect(disp.writeSpy).toHaveBeenCalledWith("app:write:task:create", payload, expect.anything());
    expect(sent()).toStrictEqual(payload);
  });

  test("a second submit diffs against the rebased baseline, not the original initial", async () => {
    const { disp, form } = taskForm(
      { title: "hello" },
      { type: "app:write:task:update", payloadMode: "changes" },
    );

    form.setField("title", "world");
    await form.submit();
    expect(form.getSnapshot().initial.title).toBe("world");

    // Back to the ORIGINAL value: clean against a stale baseline, a change against the new one.
    form.setField("title", "hello");
    await form.submit();

    expect(disp.writeSpy).toHaveBeenCalledTimes(2);
    expect(disp.writeSpy.mock.calls[1]?.slice(0, 2)).toEqual([
      "app:write:task:update",
      { title: "hello" },
    ]);
  });

  test("stale-submit race: edits during the in-flight write stay dirty after success", async () => {
    const { dispatcher, resolve } = slowDispatcher();
    const form = createFormController({
      initial: { title: "" },
      submit: { dispatcher, type: "app:write:task:create" },
    });
    form.setField("title", "hello");

    const submitPromise = form.submit();
    form.setField("title", "world");
    resolve();
    await submitPromise;

    // The baseline is what was submitted, so the in-flight edit stays and can be sent again.
    const snap = form.getSnapshot();
    expect(snap.values.title).toBe("world");
    expect(snap.initial.title).toBe("hello");
    expect(snap.isDirty).toBe(true);
    expect(snap.changes).toEqual({ title: "world" });
  });

  test("concurrent submit(): a double click produces ONE write, both see the same result", async () => {
    const response: WriteResult = { isSuccess: true, data: { id: "only-one" } };
    const { disp, form } = taskForm({ title: "hello" }, { response });

    const [first, second] = await Promise.all([form.submit(), form.submit()]);

    expect(disp.writeSpy).toHaveBeenCalledTimes(1);
    expect(first.isSuccess).toBe(true);
    expect(second.isSuccess).toBe(true);
  });

  test("buildPayload: composes parent + child controllers into nested payload", async () => {
    const parent = createFormController({ initial: { title: "Order #1" } });
    const line1 = createFormController({ initial: { product: "Widget", qty: 2 } });
    const line2 = createFormController({ initial: { product: "Gadget", qty: 5 } });
    const { disp, form } = taskForm(parent.getSnapshot().values, {
      type: "orders:write:order:create",
      buildPayload: (snap) => ({
        ...snap.values,
        lines: [line1.getSnapshot().values, line2.getSnapshot().values],
      }),
    });

    await form.submit();

    expect(disp.writeSpy).toHaveBeenCalledWith(
      "orders:write:order:create",
      {
        title: "Order #1",
        lines: [
          { product: "Widget", qty: 2 },
          { product: "Gadget", qty: 5 },
        ],
      },
      expect.anything(),
    );
  });

  test("buildPayload is called once at submit-start, not re-called during in-flight", async () => {
    const { dispatcher, resolve } = slowDispatcher();
    let buildCalls = 0;
    const form = createFormController({
      initial: { title: "a" },
      submit: {
        dispatcher,
        type: "app:write:x:create",
        buildPayload: (snap) => {
          buildCalls++;
          return { title: snap.values.title };
        },
      },
    });

    const submitPromise = form.submit();
    form.setField("title", "mutated");
    resolve();
    await submitPromise;

    expect(buildCalls).toBe(1);
  });

  test("submit with schema + payloadMode='values' validates BEFORE dispatch", async () => {
    const { disp, form } = taskForm(
      { title: "" },
      { schema: z.object({ title: z.string().min(1) }) },
    );

    expect((await form.submit()).validationBlocked).toBe(true);
    expect(disp.writeSpy).not.toHaveBeenCalled();
  });

  test("cross-field refine still blocks submit when validateScope is set", async () => {
    const schema = z
      .object({ title: z.string().min(1), note: z.string() })
      .refine((v) => v.title !== v.note, { message: "title and note must differ" });
    const { disp, form } = taskForm(
      { title: "same", note: "same" },
      { schema, validateScope: ["title"] },
    );

    expect((await form.submit()).validationBlocked).toBe(true);
    expect(disp.writeSpy).not.toHaveBeenCalled();
  });

  test("intentional empty clear survives second submit after rebase", async () => {
    const schema = z.object({ title: z.string().min(1), note: z.string().optional() });
    const { form, sent } = taskForm({ title: "t", note: "x" }, { schema });

    form.setField("note", "");
    expect((await form.submit()).isSuccess).toBe(true);
    expect(sent(0)).toMatchObject({ note: "" });

    form.setField("title", "t2");
    expect((await form.submit()).isSuccess).toBe(true);
    expect(sent(1)).toMatchObject({ note: "" });
  });
});
