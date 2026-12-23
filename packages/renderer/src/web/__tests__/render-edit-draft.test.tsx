import { describe, expect, mock, spyOn, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { sleep } from "@cosmicdrift/kumiko-testing/helpers";
import type { ComponentProps } from "react";
import * as z from "zod";
import { PATCH_DRAFT_SAVE_DEBOUNCE_MS } from "../../components/use-wizard-form-draft.ts";
import type { Dispatcher, SubmitResult } from "../../headless/index.ts";
import {
  DispatcherProvider,
  type DraftStorage,
  DraftStorageProvider,
  RenderEdit,
  type RenderEditControls,
} from "../../index.ts";
import { makeDispatcher, orderEntity, type TestValues } from "./_render-edit-helpers.tsx";
import {
  act,
  createFakeDraftStorage,
  createMockDispatcher,
  fireEvent,
  type MockWriteHandler,
  render,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

type Values = TestValues & { apiToken?: string; iban?: string };

type DraftBlob = {
  readonly values: Record<string, unknown>;
  readonly stepIndex: number;
  readonly draftKey?: string;
};
type StoredDraft = DraftBlob & { readonly savedAt: string };

function wizardScreen(
  id: string,
  { draft = true, basics = ["title"] }: { draft?: boolean; basics?: readonly string[] } = {},
): EntityEditScreenDefinition {
  return {
    id: `orders:screen:${id}`,
    type: "entityEdit",
    entity: "order",
    layout: {
      mode: "wizard",
      ...(draft && { draft: true }),
      sections: [
        { title: "Basics", columns: 1, fields: basics.map((field) => ({ field })) },
        { title: "Details", columns: 1, fields: [{ field: "count" }] },
      ],
    },
  };
}

const draftScreen = wizardScreen("order-wizard-draft");

type EditOverrides = Partial<ComponentProps<typeof RenderEdit<Values>>> & {
  readonly dispatcher: Dispatcher;
  /** Without it RenderEdit runs on its built-in draft storage. */
  readonly storage?: DraftStorage;
};

function renderEdit({ dispatcher, storage, ...props }: EditOverrides) {
  const edit = (
    <RenderEdit<Values>
      screen={draftScreen}
      entity={orderEntity}
      featureName="orders"
      initial={{ title: "", count: 0 }}
      writeCommand="order:create"
      {...props}
    />
  );
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      {storage === undefined ? (
        edit
      ) : (
        <DraftStorageProvider value={storage}>{edit}</DraftStorageProvider>
      )}
    </DispatcherProvider>,
  );
}

function controlsProbe() {
  const probe: {
    current?: RenderEditControls<Values>;
    onControlsReady: (controls: RenderEditControls<Values>) => void;
  } = {
    onControlsReady: (controls) => {
      probe.current = controls;
    },
  };
  return probe;
}

function inputOf(field: string, container?: HTMLElement): HTMLInputElement {
  const queries = container === undefined ? screen : within(container);
  return queries.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;
}

function typeInto(field: string, value: string, container?: HTMLElement): void {
  fireEvent.change(inputOf(field, container), { target: { value } });
}

async function submitForm(container?: HTMLElement): Promise<void> {
  const queries = container === undefined ? screen : within(container);
  await act(async () => {
    fireEvent.submit(queries.getByTestId("render-edit-form"));
    await Promise.resolve();
  });
}

async function press(testId: "render-edit-wizard-next" | "render-edit-submit"): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
    await Promise.resolve();
  });
}

const stepLabel = () => screen.getByTestId("render-edit-wizard-step-label").textContent;

describe("RenderEdit wizard draft", () => {
  function isDraftSavePayload(payload: unknown): payload is DraftBlob {
    return (
      typeof payload === "object" &&
      payload !== null &&
      "values" in payload &&
      "stepIndex" in payload
    );
  }

  // Single-slot fake of the bundled form-draft feature: proves RenderEdit round-trips
  // real values and the real step through the dispatcher, not just the command names.
  function makeDraftDispatcher() {
    const store: { current: DraftBlob | null } = { current: null };
    const calls: string[] = [];
    const saves: DraftBlob[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string) => {
        calls.push(type);
        if (type === "form-draft:query:get") {
          return { isSuccess: true, data: { draft: store.current } };
        }
        return { isSuccess: true, data: {} };
      },
      write: async (type: string, payload: unknown) => {
        calls.push(type);
        if (type === "form-draft:write:save" && isDraftSavePayload(payload)) {
          saves.push(payload);
          store.current = { values: payload.values, stepIndex: payload.stepIndex };
        } else if (type === "form-draft:write:discard") {
          store.current = null;
        }
        return { isSuccess: true, data: { id: "1" } };
      },
    });
    const saveCount = () => calls.filter((c) => c === "form-draft:write:save").length;
    return { dispatcher, store, calls, saves, saveCount };
  }

  test("values and step survive a remount", async () => {
    const { dispatcher } = makeDraftDispatcher();
    // The DraftStorage instance (sessionStorage in production) survives the remount;
    // without it there is no draftId to resume and the mount would use query:list.
    const storage = createFakeDraftStorage();
    const first = renderEdit({ dispatcher, storage });

    typeInto("title", "Acme");
    await submitForm();
    first.unmount();
    renderEdit({ dispatcher, storage });

    await waitFor(() => screen.getByTestId("field-count"));
    expect(screen.getByTestId("field-title").closest("[hidden]")).not.toBeNull();
    expect(stepLabel()).toContain("2");

    fireEvent.click(screen.getByTestId("render-edit-wizard-back"));
    expect(inputOf("title").value).toBe("Acme");
  });

  // Security: the draft blob is stored in the clear server-side and restored in
  // plaintext on resume, so a typed secret must never reach it.
  test.each([
    ["password-format", "apiToken", { type: "text", format: "password" }, "hunter2"],
    ["writeOnly", "apiToken", { type: "text", writeOnly: true }, "hunter2"],
    ["sensitive", "iban", { type: "text", sensitive: true }, "DE89370400440532013000"],
  ])("a %s field is stripped from the draft save payload", async (_kind, field, def, secret) => {
    const { dispatcher, saves } = makeDraftDispatcher();
    renderEdit({
      dispatcher,
      storage: createFakeDraftStorage(),
      screen: wizardScreen("order-wizard-draft-secret", { basics: ["title", field] }),
      entity: {
        fields: {
          title: { type: "text", required: true },
          [field]: def,
          count: { type: "number" },
        },
      } as unknown as EntityDefinition,
      initial: { title: "", count: 0, [field]: "" },
    });

    typeInto("title", "Acme");
    typeInto(field, secret);
    await press("render-edit-wizard-next");

    expect(saves.length).toBeGreaterThan(0);
    const saved = saves[0] as DraftBlob;
    expect(saved.values["title"]).toBe("Acme");
    expect(Object.keys(saved.values)).not.toContain(field);
    expect(JSON.stringify(saved.values)).not.toContain(secret);
  });

  // Bare crypto.randomUUID() breaks in non-secure contexts and React Native/Hermes
  // without a polyfill, so mintDraftId() needs its fallback.
  test("draft id still mints when crypto.randomUUID is unavailable", async () => {
    const cryptoRef = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
    const original = cryptoRef?.randomUUID;
    // `randomUUID` lives on crypto's prototype (non-configurable): `delete` is a
    // silent no-op there, so shadow it with an own `undefined`.
    if (cryptoRef) cryptoRef.randomUUID = undefined;

    try {
      const { dispatcher, saves } = makeDraftDispatcher();
      renderEdit({ dispatcher, storage: createFakeDraftStorage() });

      typeInto("title", "Acme");
      await submitForm();

      expect(saves.length).toBeGreaterThan(0);
      expect(saves[0]?.draftKey).toContain(":new:draft-");
    } finally {
      if (cryptoRef && original) cryptoRef.randomUUID = original;
    }
  });

  test("a successful submit discards the draft", async () => {
    const { dispatcher, store, calls } = makeDraftDispatcher();
    renderEdit({ dispatcher });

    typeInto("title", "Acme");
    await submitForm();
    screen.getByTestId("field-count");
    expect(store.current).not.toBeNull();

    await submitForm();

    expect(store.current).toBeNull();
    expect(calls).toContain("form-draft:write:discard");
  });

  // An untouched form in payloadMode "changes" never writes; that no-op success must
  // not discard the draft, or a host driving controls.submit() silently loses it.
  test("payloadMode 'changes' + an unchanged form: submit() keeps the draft alive", async () => {
    const { dispatcher, store, calls } = makeDraftDispatcher();
    const controls = controlsProbe();
    let submitResult: SubmitResult<unknown> | undefined;
    renderEdit({
      dispatcher,
      initial: { title: "Acme", count: 0 },
      payloadMode: "changes",
      onControlsReady: controls.onControlsReady,
      onSubmit: (result) => {
        submitResult = result;
      },
    });

    // Next saves the unmodified values: a draft exists, the form is still not dirty.
    await press("render-edit-wizard-next");
    await waitFor(() => expect(store.current).not.toBeNull());
    calls.length = 0;

    // The built-in Save button stays disabled on an unchanged form, so submit as a host.
    await act(async () => {
      await controls.current?.submit();
    });

    expect(submitResult?.validationBlocked).toBe(false);
    if (submitResult?.validationBlocked === false) {
      expect(submitResult.isSuccess).toBe(true);
      expect(submitResult.isNoOp).toBe(true);
    }
    expect(calls).not.toContain("order:create");
    expect(calls).not.toContain("form-draft:write:discard");
    expect(store.current).not.toBeNull();
  });

  test("without layout.draft nothing hits the form-draft feature", async () => {
    const { dispatcher, calls } = makeDraftDispatcher();
    renderEdit({ dispatcher, screen: wizardScreen("order-wizard-draft", { draft: false }) });

    typeInto("title", "Acme");
    await submitForm();

    screen.getByTestId("field-count");
    expect(calls.some((c) => c.startsWith("form-draft:"))).toBe(false);
  });

  // A user typing before query:get resolves must not be clobbered by the stored draft.
  test("typing while the restore query is in flight wins over the stored draft", async () => {
    type Restore = { isSuccess: true; data: { draft: DraftBlob | null } };
    let resolveRestore: (result: Restore) => void = () => {};
    const restorePromise = new Promise<Restore>((resolve) => {
      resolveRestore = resolve;
    });
    const dispatcher = createMockDispatcher({
      query: async (type: string) => {
        if (type === "form-draft:query:get") return restorePromise;
        return { isSuccess: true, data: {} };
      },
      write: async () => ({ isSuccess: true, data: { id: "1" } }),
    });
    renderEdit({ dispatcher, entityId: "order-1", writeCommand: "order:update" });

    const titleInput = inputOf("title");
    typeInto("title", "Typed while loading");
    resolveRestore({
      isSuccess: true,
      data: { draft: { values: { title: "From storage", count: 9 }, stepIndex: 1 } },
    });
    // Step 2 only shows once the restore effect ran, so the title check is meaningful.
    await waitFor(() => expect(stepLabel()).toContain("2"));

    expect(titleInput.value).toBe("Typed while loading");
  });

  // Only Next/Back used to save: a patch() on the last step was silently lost.
  test("controls.patch() on the last step persists into the draft blob (debounced)", async () => {
    const { dispatcher, store } = makeDraftDispatcher();
    const controls = controlsProbe();
    renderEdit({ dispatcher, onControlsReady: controls.onControlsReady });

    fireEvent.click(screen.getByTestId("render-edit-wizard-next"));
    screen.getByTestId("field-count");
    act(() => {
      controls.current?.patch({ count: 7 });
    });

    await waitFor(() => expect(store.current?.values["count"]).toBe(7), { timeout: 3000 });
  });

  test("remount after patch() without a Next/Back click shows the patched value", async () => {
    const { dispatcher, store } = makeDraftDispatcher();
    const storage = createFakeDraftStorage();
    const controls = controlsProbe();
    const first = renderEdit({ dispatcher, storage, onControlsReady: controls.onControlsReady });

    // patch() alone, on the first step, must mint a draftId and persist.
    act(() => {
      controls.current?.patch({ title: "Patched" });
    });
    await waitFor(() => expect(store.current).not.toBeNull(), { timeout: 3000 });
    first.unmount();
    renderEdit({ dispatcher, storage });

    await waitFor(() => expect(inputOf("title").value).toBe("Patched"), { timeout: 3000 });
  });

  test("a draftKey over the server's 256-char limit is not sent: warns and skips", async () => {
    const { dispatcher, saveCount } = makeDraftDispatcher();
    const controls = controlsProbe();
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});

    try {
      renderEdit({
        dispatcher,
        screen: { ...draftScreen, id: `orders:screen:${"x".repeat(300)}` },
        onControlsReady: controls.onControlsReady,
      });
      act(() => {
        controls.current?.patch({ count: 1 });
      });

      await waitFor(() => expect(warnSpy).toHaveBeenCalled(), { timeout: 3000 });
      expect(saveCount()).toBe(0);
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("a burst of patch() calls collapses into a single debounced draft save", async () => {
    const { dispatcher, saveCount } = makeDraftDispatcher();
    const controls = controlsProbe();
    renderEdit({ dispatcher, onControlsReady: controls.onControlsReady });
    const before = saveCount();

    act(() => {
      controls.current?.patch({ count: 1 });
      controls.current?.patch({ count: 2 });
      controls.current?.patch({ count: 3 });
    });

    await waitFor(() => expect(saveCount()).toBe(before + 1), { timeout: 3000 });
    expect(saveCount()).toBe(before + 1);

    // Wait out a full extra debounce window to prove there is no straggler save.
    await sleep(PATCH_DRAFT_SAVE_DEBOUNCE_MS + 1000);
    expect(saveCount()).toBe(before + 1);
  });

  // Unmount inside the debounce window used to only clear the timer, dropping the edit.
  test("a pending debounced patch-save flushes on unmount instead of being dropped", async () => {
    const { dispatcher, store } = makeDraftDispatcher();
    const controls = controlsProbe();
    const rendered = renderEdit({
      dispatcher,
      initial: { title: "Acme", count: 0 },
      onControlsReady: controls.onControlsReady,
    });

    fireEvent.click(screen.getByTestId("render-edit-wizard-next"));
    screen.getByTestId("field-count");
    act(() => {
      controls.current?.patch({ count: 7 });
    });
    rendered.unmount();

    await waitFor(() => expect(store.current?.values["count"]).toBe(7));
  });

  // discardDraft() must clear the pending timer, or the debounced save lands after the
  // discard and leaves an orphaned row behind.
  test("a pending debounced patch-save is killed by submit's discard", async () => {
    const { dispatcher, store, calls, saveCount } = makeDraftDispatcher();
    const controls = controlsProbe();
    renderEdit({
      dispatcher,
      initial: { title: "Acme", count: 0 },
      onControlsReady: controls.onControlsReady,
    });

    fireEvent.click(screen.getByTestId("render-edit-wizard-next"));
    screen.getByTestId("field-count");
    act(() => {
      controls.current?.patch({ count: 9 });
    });
    await press("render-edit-submit");

    expect(calls).toContain("form-draft:write:discard");
    const savesAtSubmit = saveCount();
    expect(store.current).toBeNull();

    await sleep(PATCH_DRAFT_SAVE_DEBOUNCE_MS + 1000);

    expect(saveCount()).toBe(savesAtSubmit);
    expect(store.current).toBeNull();
  });

  // The entity write already succeeded when discardDraft() runs; propagating its
  // failure would break onSubmit/navigation and risk a duplicate submit on retry.
  test("a rejected discard write does not break an otherwise successful submit", async () => {
    const seenResults: SubmitResult<unknown>[] = [];
    const write = mock<MockWriteHandler>(async (type: string) => {
      if (type === "form-draft:write:discard") throw new Error("network error");
      return { isSuccess: true, data: { id: "1" } };
    });
    renderEdit({
      dispatcher: makeDispatcher(write),
      storage: createFakeDraftStorage(),
      onSubmit: (r) => seenResults.push(r),
    });

    typeInto("title", "Acme");
    await press("render-edit-wizard-next");
    typeInto("count", "5");
    await act(async () => {
      fireEvent.click(screen.getByTestId("render-edit-submit"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(seenResults).toHaveLength(1);
    expect(seenResults[0]?.isSuccess).toBe(true);
  });

  // `disabled` means "no input/no write", not "no navigation". Next must step forward
  // without validate() (nobody could fill the field) and without saveDraft().
  test("disabled: Next on step 0 navigates without validating or writing a draft", async () => {
    const write = mock<MockWriteHandler>(async () => ({ isSuccess: true, data: { id: "1" } }));
    renderEdit({
      dispatcher: makeDispatcher(write),
      storage: createFakeDraftStorage(),
      schema: z.object({ title: z.string().min(1), count: z.number().optional() }),
      disabled: true,
    });

    screen.getByTestId("field-title");
    fireEvent.click(screen.getByTestId("render-edit-wizard-next"));

    screen.getByTestId("field-count");
    expect(screen.getByTestId("field-title").closest("[hidden]")).not.toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});

describe("RenderEdit create-mode draftId", () => {
  const screenDef = wizardScreen("order-wizard-draftid");
  const createPrefix = `${screenDef.id}:new:`;

  // Keyed by draftKey (unlike the single-slot fake above) to tell parallel create
  // sessions apart and to back the query:list fallback (picker, adopt).
  function makeMultiDraftDispatcher() {
    const drafts = new Map<string, StoredDraft>();
    let seq = 0;
    const dispatcher = createMockDispatcher({
      query: async (type: string, payload: unknown) => {
        if (type === "form-draft:query:get") {
          const { draftKey } = payload as { draftKey: string };
          return { isSuccess: true, data: { draft: drafts.get(draftKey) ?? null } };
        }
        if (type === "form-draft:query:list") {
          const { screenId } = payload as { screenId: string };
          const matches = [...drafts.entries()]
            .filter(([key]) => key.startsWith(`${screenId}:`))
            .map(([key, { stepIndex, savedAt }]) => ({
              id: key,
              draftKey: key,
              stepIndex,
              savedAt,
            }));
          return { isSuccess: true, data: { drafts: matches } };
        }
        return { isSuccess: true, data: {} };
      },
      write: async (type: string, payload: unknown) => {
        if (type === "form-draft:write:save") {
          const { draftKey, values, stepIndex } = payload as DraftBlob & { draftKey: string };
          seq += 1;
          const savedAt = `2026-01-01T00:00:${String(seq).padStart(2, "0")}Z`;
          drafts.set(draftKey, { values, stepIndex, savedAt });
        } else if (type === "form-draft:write:discard") {
          const { draftKey } = payload as { draftKey: string };
          drafts.delete(draftKey);
        }
        return { isSuccess: true, data: { id: "1" } };
      },
    });
    return { dispatcher, drafts };
  }

  function seedDraft(
    drafts: Map<string, StoredDraft>,
    key: string,
    title: string,
    { count = 0, savedAt = "2026-01-01T00:00:00Z" } = {},
  ): void {
    drafts.set(key, { values: { title, count }, stepIndex: 0, savedAt });
  }

  const mintedKeys = (drafts: Map<string, StoredDraft>, ...seeded: string[]) =>
    [...drafts.keys()].filter(
      (key) => key.startsWith(createPrefix) && !seeded.includes(key.slice(createPrefix.length)),
    );

  const titleOf = (drafts: Map<string, StoredDraft>, key: string) =>
    drafts.get(key)?.values["title"];

  const picker = () => screen.getByTestId("render-edit-draft-picker");

  function renderCreate(dispatcher: Dispatcher, storage = createFakeDraftStorage()) {
    return renderEdit({ dispatcher, storage, screen: screenDef });
  }

  // A shared DraftStorage is one browser tab with two open create forms: the mint keys
  // off each component's own draftId state, not a re-read of the shared slot.
  const separateStorages = () => [createFakeDraftStorage(), createFakeDraftStorage()] as const;
  const sharedStorage = () => {
    const storage = createFakeDraftStorage();
    return [storage, storage] as const;
  };

  test.each([
    ["their own DraftStorage", separateStorages],
    ["one shared DraftStorage", sharedStorage],
  ])("two parallel create sessions with %s get different draftKeys", async (_name, storages) => {
    const { dispatcher, drafts } = makeMultiDraftDispatcher();
    const [storageA, storageB] = storages();
    const sessionA = renderCreate(dispatcher, storageA);
    const sessionB = renderCreate(dispatcher, storageB);

    typeInto("title", "Session A", sessionA.container);
    await submitForm(sessionA.container);
    typeInto("title", "Session B", sessionB.container);
    await submitForm(sessionB.container);

    const createDraftKeys = mintedKeys(drafts);
    expect(createDraftKeys).toHaveLength(2);
    const [keyA, keyB] = createDraftKeys as [string, string];
    expect(keyA).not.toBe(keyB);
    const titles = createDraftKeys.map((key) => titleOf(drafts, key)).sort();
    expect(titles).toEqual(["Session A", "Session B"]);
  });

  // The one open draft may be a parallel session's: adopting it silently would hand
  // this tab someone else's in-progress work.
  test("cleared storage with exactly one open draft still shows the picker", async () => {
    const { dispatcher, drafts } = makeMultiDraftDispatcher();
    seedDraft(drafts, `${createPrefix}existing-id`, "Resumed");
    renderCreate(dispatcher);

    await waitFor(() => screen.getByTestId("render-edit-draft-picker"));
    expect(inputOf("title").value).toBe("");
    expect(picker().textContent).toContain("Found an open draft for this form");
    expect(picker().textContent).not.toContain("kumiko.form.draft.resume-single");
    expect(screen.getByTestId("render-edit-draft-start-new").textContent).toBe("Start new");
  });

  test("start-new on a one-candidate picker clears it and leaves the candidate alone", async () => {
    const { dispatcher, drafts } = makeMultiDraftDispatcher();
    seedDraft(drafts, `${createPrefix}existing-id`, "Resumed");
    renderCreate(dispatcher);

    await waitFor(() => screen.getByTestId("render-edit-draft-picker"));
    fireEvent.click(screen.getByTestId("render-edit-draft-start-new"));
    expect(screen.queryByTestId("render-edit-draft-picker")).toBeNull();

    typeInto("title", "Brand new");
    await press("render-edit-wizard-next");

    expect(titleOf(drafts, `${createPrefix}existing-id`)).toBe("Resumed");
    const minted = mintedKeys(drafts, "existing-id");
    expect(minted).toHaveLength(1);
    expect(titleOf(drafts, minted[0] as string)).toBe("Brand new");
  });

  function seedTwoDrafts(drafts: Map<string, StoredDraft>): void {
    seedDraft(drafts, `${createPrefix}draft-1`, "First draft");
    seedDraft(drafts, `${createPrefix}draft-2`, "Second draft", {
      savedAt: "2026-01-02T00:00:00Z",
    });
  }

  test("cleared storage with multiple open drafts: picking one in the picker resumes it", async () => {
    const { dispatcher, drafts } = makeMultiDraftDispatcher();
    seedTwoDrafts(drafts);
    renderCreate(dispatcher);

    await waitFor(() => screen.getByTestId("render-edit-draft-picker"));
    expect(picker().textContent).toContain("Found multiple open drafts");
    fireEvent.click(screen.getByTestId(`render-edit-draft-pick-${createPrefix}draft-2`));

    await waitFor(() => expect(inputOf("title").value).toBe("Second draft"));
    expect(screen.queryByTestId("render-edit-draft-picker")).toBeNull();
  });

  test("minting a draftId clears a stale picker", async () => {
    const { dispatcher, drafts } = makeMultiDraftDispatcher();
    seedTwoDrafts(drafts);
    renderCreate(dispatcher);
    await waitFor(() => screen.getByTestId("render-edit-draft-picker"));

    // The user ignores the picker and starts a new record.
    typeInto("title", "Fresh session");
    await press("render-edit-wizard-next");

    // A surviving picker could repoint draftKey at an unrelated draft mid-edit.
    expect(screen.queryByTestId("render-edit-draft-picker")).toBeNull();
    const minted = mintedKeys(drafts, "draft-1", "draft-2");
    expect(minted).toHaveLength(1);
    expect(titleOf(drafts, minted[0] as string)).toBe("Fresh session");
    expect(titleOf(drafts, `${createPrefix}draft-1`)).toBe("First draft");
    expect(titleOf(drafts, `${createPrefix}draft-2`)).toBe("Second draft");
  });

  test("discarding a draft doesn't re-arm the list fallback", async () => {
    const { dispatcher: baseDispatcher, drafts } = makeMultiDraftDispatcher();
    const otherKey = `${createPrefix}other-session`;
    seedDraft(drafts, otherKey, "Someone else's draft");
    // didListRef gates exactly this call, so counting it beats any DOM side effect.
    let listCallCount = 0;
    const dispatcher = createMockDispatcher({
      query: async (type, payload, opts) => {
        if (type === "form-draft:query:list") listCallCount += 1;
        return baseDispatcher.query(type, payload, opts);
      },
      write: (type, payload, opts) => baseDispatcher.write(type, payload, opts),
      batch: (commands, opts) => baseDispatcher.batch(commands, opts),
    });
    renderCreate(dispatcher);

    await waitFor(() => screen.getByTestId("render-edit-draft-picker"));
    fireEvent.click(screen.getByTestId(`render-edit-draft-pick-${otherKey}`));
    await waitFor(() => expect(inputOf("title").value).toBe("Someone else's draft"));
    expect(listCallCount).toBe(1);

    // A real submit (not only a draft-saving Next) discards the adopted draftId.
    typeInto("title", "My own record");
    await press("render-edit-wizard-next");
    typeInto("count", "5");
    await press("render-edit-submit");
    expect(drafts.has(otherKey)).toBe(false);

    // Another tab's draft appears. A re-armed fallback would adopt it, jump back to
    // step 0 and overwrite the just-submitted values.
    seedDraft(drafts, `${createPrefix}yet-another-session`, "A completely different draft", {
      savedAt: "2026-01-03T00:00:00Z",
    });
    // query, filter, setDraftId, restore GET and setValues need several turns.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(listCallCount).toBe(1);
    expect(screen.getByTestId("field-title").closest("[hidden]")).not.toBeNull();
    expect(screen.queryByTestId("render-edit-draft-picker")).toBeNull();
    expect(inputOf("count").value).toBe("5");
  });

  test("edit-mode draftKey stays screenId:entityId", async () => {
    const { dispatcher, drafts } = makeMultiDraftDispatcher();
    renderEdit({
      dispatcher,
      storage: createFakeDraftStorage(),
      screen: screenDef,
      initial: { title: "Existing", count: 5 },
      entityId: "order-77",
      writeCommand: "order:update",
    });

    typeInto("title", "Existing edited");
    await submitForm();

    expect([...drafts.keys()]).toEqual([`${screenDef.id}:order-77`]);
  });

  test("switching entityId does not load the previous entity's draft", async () => {
    const { dispatcher, drafts } = makeMultiDraftDispatcher();
    seedDraft(drafts, `${screenDef.id}:order-A`, "Draft for A", { count: 1 });
    const open = (entityId: string) =>
      renderEdit({
        dispatcher,
        storage: createFakeDraftStorage(),
        screen: screenDef,
        entityId,
        writeCommand: "order:update",
      });

    const first = open("order-A");
    await waitFor(() => expect(inputOf("title").value).toBe("Draft for A"));
    first.unmount();
    open("order-B");

    expect(inputOf("title").value).toBe("");
  });
});
