import { describe, expect, spyOn, test } from "bun:test";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { PATCH_DRAFT_SAVE_DEBOUNCE_MS } from "../../components/use-wizard-form-draft.ts";
import type { SubmitResult } from "../../headless/index.ts";
import {
  type EditOptions,
  type EditProps,
  entityWith,
  isHidden,
  mountControlled,
  next,
  press,
  save,
  section,
  submitForm,
  wizardScreen,
} from "./_render-edit-stage.tsx";
import {
  act,
  createFakeDraftStorage,
  createMockDispatcher,
  fireEvent,
  inputOf,
  screen,
  typeInto,
  waitFor,
  within,
} from "./test-utils.tsx";

type DraftBlob = { readonly values: Record<string, unknown>; readonly stepIndex: number };
type DraftSave = DraftBlob & { readonly draftKey: string };

const draftScreen = wizardScreen({ draft: true });
const newKey = (draftId: string) => `${draftScreen.id}:new:${draftId}`;
const acme = { initial: { title: "Acme", count: 0 } };

// Fake of the bundled form-draft feature: proves RenderEdit round-trips real values and the
// real step through the dispatcher, not just the command names.
function draftServer(seeded: Record<string, string> = {}, discardFails = false) {
  const drafts = new Map<string, DraftBlob & { savedAt: string }>();
  const store = (draftKey: string, { values, stepIndex }: DraftBlob) => {
    const savedAt = `2026-01-01T00:00:${String(drafts.size).padStart(2, "0")}Z`;
    drafts.set(draftKey, { values, stepIndex, savedAt });
  };
  for (const [key, title] of Object.entries(seeded)) {
    store(key, { values: { title, count: 0 }, stepIndex: 0 });
  }
  const queries: string[] = [];
  const dispatcher = createMockDispatcher({
    query: (type, payload) => {
      queries.push(type);
      const { draftKey, screenId } = payload as { draftKey: string; screenId: string };
      if (type === "form-draft:query:get") {
        return { isSuccess: true, data: { draft: drafts.get(draftKey) ?? null } };
      }
      const listed = Array.from(drafts, ([key, { stepIndex, savedAt }]) => ({
        id: key,
        draftKey: key,
        stepIndex,
        savedAt,
      })).filter((draft) => draft.draftKey.startsWith(`${screenId}:`));
      return { isSuccess: true, data: { drafts: listed } };
    },
    write: async (type, payload) => {
      const draft = payload as DraftSave;
      if (type === "form-draft:write:save") store(draft.draftKey, draft);
      if (type === "form-draft:write:discard") {
        if (discardFails) throw new Error("network error");
        drafts.delete(draft.draftKey);
      }
      return { isSuccess: true, data: { id: "1" } };
    },
  });
  return {
    dispatcher,
    drafts,
    store,
    queries,
    sentTypes: () => dispatcher.sent.map((write) => write.type),
    saves: () =>
      dispatcher.sent
        .filter((write) => write.type === "form-draft:write:save")
        .map((write) => write.payload as DraftSave),
    /** The values of the only draft. */
    saved: () => Array.from(drafts.values(), (draft) => draft.values)[0],
    titles: () => Array.from(drafts.values(), (draft) => draft.values["title"]).sort(),
  };
}
type DraftServer = ReturnType<typeof draftServer>;

const mountDraft = (server: DraftServer, props: EditProps = {}, options: EditOptions = {}) =>
  mountControlled(
    { screen: draftScreen, initial: { title: "", count: 0 }, ...props },
    { dispatcher: server.dispatcher, storage: createFakeDraftStorage(), ...options },
  );
const stepLabel = () => screen.getByTestId("render-edit-wizard-step-label").textContent;
/** Lands within the debounce window of a patch. */
const debounced = (check: () => void) => waitFor(check, { timeout: 3000 });
/** Waits out a full extra debounce window to prove there is no straggler save. */
const outlastDebounce = () => sleep(PATCH_DRAFT_SAVE_DEBOUNCE_MS + 1000);

describe("RenderEdit wizard draft", () => {
  test("values and step survive a remount", async () => {
    const server = draftServer();
    // The DraftStorage instance (sessionStorage in production) survives the remount;
    // without it there is no draftId to resume and the mount would use query:list.
    const storage = createFakeDraftStorage();
    const first = mountDraft(server, {}, { storage });
    typeInto("title", "Acme");
    await submitForm();
    first.unmount();

    mountDraft(server, {}, { storage });
    await waitFor(() => expect(stepLabel()).toContain("2"));
    expect([isHidden("title"), isHidden("count")]).toEqual([true, false]);
    await press("render-edit-wizard-back");
    expect(inputOf("title").value).toBe("Acme");
  });

  // Security: the draft blob is stored in the clear server-side and restored in
  // plaintext on resume, so a typed secret must never reach it.
  test.each([
    ["password-format", "apiToken", { type: "text", format: "password" }, "hunter2"],
    ["writeOnly", "apiToken", { type: "text", writeOnly: true }, "hunter2"],
    ["sensitive", "iban", { type: "text", sensitive: true }, "DE89370400440532013000"],
  ])("a %s field is stripped from the draft save payload", async (_kind, field, def, secret) => {
    const server = draftServer();
    mountDraft(server, {
      screen: wizardScreen({
        draft: true,
        sections: [section("Basics", "title", field), section("Details", "count")],
      }),
      entity: entityWith({
        title: { type: "text", required: true },
        [field]: def,
        count: { type: "number" },
      }),
      initial: { title: "", count: 0, [field]: "" },
    });
    typeInto("title", "Acme");
    typeInto(field, secret);
    await next();

    expect(server.saves()[0]?.values).toMatchObject({ title: "Acme" });
    expect(server.saves()[0]?.values).not.toHaveProperty(field);
    expect(JSON.stringify(server.saves())).not.toContain(secret);
  });

  // Bare crypto.randomUUID() breaks in non-secure contexts and React Native/Hermes
  // without a polyfill, so mintDraftId() needs its fallback.
  test("draft id still mints when crypto.randomUUID is unavailable", async () => {
    // `randomUUID` lives on crypto's prototype (non-configurable): `delete` is a silent no-op
    // there, so shadow it with an own `undefined`.
    Object.defineProperty(globalThis.crypto, "randomUUID", {
      value: undefined,
      configurable: true,
    });
    try {
      const server = draftServer();
      mountDraft(server);
      typeInto("title", "Acme");
      await submitForm();
      expect(server.saves()[0]?.draftKey).toContain(":new:draft-");
    } finally {
      Reflect.deleteProperty(globalThis.crypto, "randomUUID");
    }
  });

  test("a successful submit discards the draft, here on the built-in draft storage", async () => {
    const server = draftServer();
    mountDraft(server, {}, { storage: undefined });
    typeInto("title", "Acme");
    await submitForm();
    expect(isHidden("count")).toBe(false);
    expect(server.drafts.size).toBe(1);

    await submitForm();
    expect(server.drafts.size).toBe(0);
    expect(server.sentTypes()).toContain("form-draft:write:discard");
  });

  // An untouched form in payloadMode "changes" never writes; that no-op success must
  // not discard the draft, or a host driving controls.submit() silently loses it.
  test("payloadMode 'changes' + an unchanged form: submit() keeps the draft alive", async () => {
    const server = draftServer();
    const results: SubmitResult<unknown>[] = [];
    const { controls } = mountDraft(server, {
      initial: { title: "Acme", count: 0 },
      payloadMode: "changes",
      onSubmit: (result) => results.push(result),
    });
    // Next saves the unmodified values: a draft exists, the form is still not dirty.
    await next();
    expect(server.drafts.size).toBe(1);

    // The built-in Save button stays disabled on an unchanged form, so submit as a host.
    await act(() => controls().submit());
    expect(results).toMatchObject([{ validationBlocked: false, isSuccess: true, isNoOp: true }]);
    expect(server.sentTypes()).toEqual(["form-draft:write:save"]);
    expect(server.drafts.size).toBe(1);
  });

  test("without layout.draft nothing hits the form-draft feature", async () => {
    const server = draftServer();
    mountDraft(server, { screen: wizardScreen() });
    typeInto("title", "Acme");
    await submitForm();
    expect(isHidden("count")).toBe(false);
    expect([...server.queries, ...server.sentTypes()].join()).not.toContain("form-draft:");
  });

  // A user typing before query:get resolves must not be clobbered by the stored draft.
  test("typing while the restore query is in flight wins over the stored draft", async () => {
    let answerRestore: (data: { draft: DraftBlob }) => void = () => {};
    const restore = new Promise<{ isSuccess: true; data: unknown }>((resolve) => {
      answerRestore = (data) => resolve({ isSuccess: true, data });
    });
    const dispatcher = createMockDispatcher({ query: () => restore });
    mountDraft(draftServer(), { entityId: "order-1" }, { dispatcher });

    typeInto("title", "Typed while loading");
    answerRestore({ draft: { values: { title: "From storage", count: 9 }, stepIndex: 1 } });
    // Step 2 only shows once the restore effect ran, so the title check is meaningful.
    await waitFor(() => expect(stepLabel()).toContain("2"));
    expect(inputOf("title").value).toBe("Typed while loading");
  });

  // The entity write already succeeded when discardDraft() runs; propagating its
  // failure would break onSubmit/navigation and risk a duplicate submit on retry.
  test("a rejected discard write does not break an otherwise successful submit", async () => {
    const results: SubmitResult<unknown>[] = [];
    const server = draftServer({}, true);
    mountDraft(server, { onSubmit: (result) => results.push(result) });
    typeInto("title", "Acme");
    await next();
    typeInto("count", "5");
    await save();
    expect(server.sentTypes()).toContain("form-draft:write:discard");
    expect(results.map((result) => result.isSuccess)).toEqual([true]);
  });

  // `disabled` means "no input/no write", not "no navigation". Next must step forward
  // without validate() (nobody could fill the field) and without saveDraft().
  test("disabled: Next navigates without validating or writing a draft", async () => {
    const server = draftServer();
    const schema = z.object({ title: z.string().min(1), count: z.number().optional() });
    mountDraft(server, { schema, disabled: true });
    await next();
    expect([isHidden("title"), isHidden("count")]).toEqual([true, false]);
    expect(server.sentTypes()).toEqual([]);
  });
});

describe("RenderEdit draft saves after controls.patch()", () => {
  // Only Next/Back used to save: a patch() on the last step was silently lost.
  test("a patch on the last step persists into the draft (debounced)", async () => {
    const server = draftServer();
    const { controls } = mountDraft(server);
    await next();
    act(() => controls().patch({ count: 7 }));
    await debounced(() => expect(server.saved()?.["count"]).toBe(7));
  });

  test("a patch alone, on the first step, mints a draft that a remount restores", async () => {
    const server = draftServer();
    const storage = createFakeDraftStorage();
    const { controls, unmount } = mountDraft(server, {}, { storage });
    act(() => controls().patch({ title: "Patched" }));
    await debounced(() => expect(server.drafts.size).toBe(1));
    unmount();

    mountDraft(server, {}, { storage });
    await debounced(() => expect(inputOf("title").value).toBe("Patched"));
  });

  test("a draftKey over the server's 256-char limit is not sent: warns and skips", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const server = draftServer();
      const screenDef = { ...draftScreen, id: `orders:screen:${"x".repeat(300)}` };
      const { controls } = mountDraft(server, { screen: screenDef });
      act(() => controls().patch({ count: 1 }));
      await debounced(() => expect(warn).toHaveBeenCalled());
      expect(server.saves()).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  test("a burst of patches collapses into a single draft save", async () => {
    const server = draftServer();
    const { controls } = mountDraft(server);
    act(() => {
      for (const count of [1, 2, 3]) controls().patch({ count });
    });
    await debounced(() => expect(server.saves()).toHaveLength(1));
    await outlastDebounce();
    expect(server.saves()).toHaveLength(1);
  });

  // Unmount inside the debounce window used to only clear the timer, dropping the edit.
  test("a pending save flushes on unmount instead of being dropped", async () => {
    const server = draftServer();
    const { controls, unmount } = mountDraft(server, acme);
    await next();
    act(() => controls().patch({ count: 7 }));
    unmount();
    await waitFor(() => expect(server.saved()?.["count"]).toBe(7));
  });

  // discardDraft() must clear the pending timer, or the debounced save lands after the
  // discard and leaves an orphaned row behind.
  test("a pending save is killed by submit's discard", async () => {
    const server = draftServer();
    const { controls } = mountDraft(server, acme);
    await next();
    act(() => controls().patch({ count: 9 }));
    await save();
    expect(server.sentTypes()).toContain("form-draft:write:discard");
    expect(server.drafts.size).toBe(0);

    const savesAtSubmit = server.saves().length;
    await outlastDebounce();
    expect(server.saves()).toHaveLength(savesAtSubmit);
    expect(server.drafts.size).toBe(0);
  });
});

describe("RenderEdit draft per record", () => {
  // A shared DraftStorage is one browser tab with two open create forms: the mint keys
  // off each component's own draftId state, not a re-read of the shared slot.
  test.each([
    ["their own DraftStorage", false],
    ["one shared DraftStorage", true],
  ])("two parallel create sessions with %s get different drafts", async (_name, shared) => {
    const server = draftServer();
    const storageA = createFakeDraftStorage();
    const storageB = shared ? storageA : createFakeDraftStorage();
    const sessions = [
      { title: "Session A", form: mountDraft(server, {}, { storage: storageA }) },
      { title: "Session B", form: mountDraft(server, {}, { storage: storageB }) },
    ];
    for (const { title, form } of sessions) {
      const own = within(form.container);
      const input = own.getByTestId("field-title").querySelector("input") as HTMLInputElement;
      fireEvent.change(input, { target: { value: title } });
      await act(async () => fireEvent.submit(own.getByTestId("render-edit-form")));
    }
    expect(server.titles()).toEqual(["Session A", "Session B"]);
    for (const key of server.drafts.keys()) expect(key).toStartWith(newKey(""));
  });

  test("a stored record keeps its own draft and never sees another record's", async () => {
    const server = draftServer({ [`${draftScreen.id}:order-A`]: "Draft for A" });
    const first = mountDraft(server, { entityId: "order-A" });
    await waitFor(() => expect(inputOf("title").value).toBe("Draft for A"));
    first.unmount();

    mountDraft(server, { entityId: "order-B" });
    expect(inputOf("title").value).toBe("");
    typeInto("title", "B edited");
    await submitForm();
    expect([...server.drafts.keys()]).toEqual([
      `${draftScreen.id}:order-A`,
      `${draftScreen.id}:order-B`,
    ]);
    expect(server.titles()).toEqual(["B edited", "Draft for A"]);
  });
});

describe("RenderEdit draft picker", () => {
  const picker = () => screen.queryByTestId("render-edit-draft-picker");
  const pick = (draftId: string) => press(`render-edit-draft-pick-${newKey(draftId)}`);
  const one = { [newKey("draft-1")]: "First draft" };
  const two = { ...one, [newKey("draft-2")]: "Second draft" };

  /** A new form in a tab whose draft storage is empty while the server has open drafts. */
  async function mountWithPicker(seeded: Record<string, string>, props: EditProps = {}) {
    const server = draftServer(seeded);
    mountDraft(server, props);
    await waitFor(() => expect(picker()).not.toBeNull());
    return server;
  }

  // The one open draft may be a parallel session's: adopting it silently would hand
  // this tab someone else's in-progress work.
  test("one open draft shows the picker; Start new leaves that draft alone", async () => {
    const server = await mountWithPicker(one);
    expect(inputOf("title").value).toBe("");
    expect(picker()?.textContent).toContain("Found an open draft for this form");
    expect(picker()?.textContent).not.toContain("kumiko.form.draft.resume-single");
    expect(screen.getByTestId("render-edit-draft-start-new").textContent).toBe("Start new");

    await press("render-edit-draft-start-new");
    expect(picker()).toBeNull();
    typeInto("title", "Brand new");
    await next();
    expect(server.titles()).toEqual(["Brand new", "First draft"]);
    expect(server.drafts.get(newKey("draft-1"))?.values["title"]).toBe("First draft");
  });

  test("picking one of several open drafts resumes it", async () => {
    await mountWithPicker(two);
    expect(picker()?.textContent).toContain("Found multiple open drafts");
    await pick("draft-2");
    await waitFor(() => expect(inputOf("title").value).toBe("Second draft"));
    expect(picker()).toBeNull();
  });

  test("a disabled form does not adopt a picked draft", async () => {
    await mountWithPicker(two, { disabled: true });
    await pick("draft-2");
    expect(picker()).not.toBeNull();
    expect(screen.getByTestId("field-value-title").textContent).not.toContain("draft");
  });

  // A surviving picker could repoint draftKey at an unrelated draft mid-edit.
  test("ignoring the picker and starting a new record clears it", async () => {
    const server = await mountWithPicker(two);
    typeInto("title", "Fresh session");
    await next();
    expect(picker()).toBeNull();
    expect(server.titles()).toEqual(["First draft", "Fresh session", "Second draft"]);
    expect(server.drafts.get(newKey("draft-1"))?.values["title"]).toBe("First draft");
    expect(server.drafts.get(newKey("draft-2"))?.values["title"]).toBe("Second draft");
  });

  test("discarding a draft doesn't re-arm the list fallback", async () => {
    const server = await mountWithPicker(one);
    // didListRef gates exactly this call, so counting it beats any DOM side effect.
    const listCalls = () => server.queries.filter((type) => type === "form-draft:query:list");
    await pick("draft-1");
    await waitFor(() => expect(inputOf("title").value).toBe("First draft"));
    expect(listCalls()).toHaveLength(1);

    // A real submit (not only a draft-saving Next) discards the adopted draftId.
    typeInto("title", "My own record");
    await next();
    typeInto("count", "5");
    await save();
    expect(server.drafts.size).toBe(0);

    // Another tab's draft appears. A re-armed fallback would adopt it, jump back to
    // step 0 and overwrite the just-submitted values.
    server.store(newKey("other-tab"), { values: { title: "Other", count: 0 }, stepIndex: 0 });
    // query, filter, setDraftId, restore GET and setValues need several turns.
    await act(() => sleep(20));

    expect(listCalls()).toHaveLength(1);
    expect(isHidden("title")).toBe(true);
    expect(picker()).toBeNull();
    expect(inputOf("count").value).toBe("5");
  });
});
