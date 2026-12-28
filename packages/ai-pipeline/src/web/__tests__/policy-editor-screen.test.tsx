// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// PolicyEditorScreen — render + wiring tests against a fake Dispatcher (same
// pattern as bundled-features/user-profile's profile-screen.test.tsx: a
// jsdom render + real DispatcherProvider/PrimitivesProvider wiring, no
// backend).

import { describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  hasUnsavedInput,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
  translationsByLocaleFromKeys,
} from "@cosmicdrift/kumiko-renderer";
import type {
  Dispatcher,
  DispatcherStatus,
  QueryResult,
  WriteResult,
} from "@cosmicdrift/kumiko-renderer/headless";
import { createStore } from "@cosmicdrift/kumiko-renderer/headless";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { AI_PIPELINE_I18N } from "../../i18n/index.ts";
import { PolicyEditorScreen } from "../policy-editor-screen.tsx";

const POLICIES_RESPONSE = {
  steps: [
    {
      stepKey: "dd:extract",
      policy: { enabled: true, params: { temperature: 0.2, retries: 1 } },
      paramsSchema: [
        { name: "temperature", kind: "number", required: true, min: 0, max: 1 },
        { name: "retries", kind: "number", required: true },
      ],
    },
  ],
};

type RevisionsResponse = {
  readonly items: readonly { revision: number; status: string; enabled: boolean }[];
  readonly activeRevision: number | null;
};

const REVISIONS_RESPONSE: RevisionsResponse = {
  items: [{ revision: 1, status: "active", enabled: true }],
  activeRevision: 1,
};

function makeDispatcher(
  writeSpy: (type: string, payload: unknown) => void,
  revisions: RevisionsResponse = REVISIONS_RESPONSE,
): Dispatcher {
  const statusStore = createStore<DispatcherStatus>("online");
  return {
    write: (async (type: string, payload: unknown): Promise<WriteResult> => {
      writeSpy(type, payload);
      return { isSuccess: true, data: {} };
    }) as Dispatcher["write"],
    query: (async (type: string): Promise<QueryResult> => {
      if (type === "ai-pipeline:query:policies") {
        return { isSuccess: true, data: POLICIES_RESPONSE };
      }
      if (type === "ai-pipeline:query:revisions") {
        return { isSuccess: true, data: revisions };
      }
      throw new Error(`unexpected query type in test: ${type}`);
    }) as Dispatcher["query"],
    batch: (async () => ({ isSuccess: true, results: [] })) as Dispatcher["batch"],
    statusStore,
    async *stream() {},
    pendingWrites: () => [],
    pendingFiles: () => [],
    // @cast-boundary test-stub — only write/query/batch/statusStore/stream
    // are exercised by this screen.
  } as unknown as Dispatcher;
}

const stubResolver = createStaticLocaleResolver();
const aiPipelineTranslations = translationsByLocaleFromKeys(AI_PIPELINE_I18N);

function renderScreen(
  writeSpy: (type: string, payload: unknown) => void,
  revisions?: typeof REVISIONS_RESPONSE,
) {
  const wrapper = ({ children }: { readonly children: ReactNode }): ReactNode => (
    <LocaleProvider
      resolver={stubResolver}
      fallbackBundles={[kumikoDefaultTranslations, aiPipelineTranslations]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <DispatcherProvider dispatcher={makeDispatcher(writeSpy, revisions)}>
          {children}
        </DispatcherProvider>
      </PrimitivesProvider>
    </LocaleProvider>
  );
  return render(<PolicyEditorScreen />, { wrapper });
}

describe("PolicyEditorScreen", () => {
  test("renders the declared step once the policies query resolves", async () => {
    const view = renderScreen(mock());
    await waitFor(() => {
      if (!view.container.textContent?.includes("dd:extract")) throw new Error("not rendered yet");
    });
    expect(view.container.textContent).toContain("dd:extract");
  });

  test("Save dispatches ai-pipeline:write:set-policy with the step's key and current params", async () => {
    const writeSpy = mock();
    const view = renderScreen(writeSpy);
    await waitFor(() => {
      if (!view.container.textContent?.includes("dd:extract")) throw new Error("not rendered yet");
    });

    const saveButton = view.getAllByText("Save")[0] as HTMLElement;
    fireEvent.click(saveButton);

    await waitFor(() => {
      if (writeSpy.mock.calls.length === 0) throw new Error("write not called yet");
    });

    const [type, payload] = writeSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(type).toBe("ai-pipeline:write:set-policy");
    expect(payload["stepKey"]).toBe("dd:extract");
    expect(payload).not.toHaveProperty("providerId");
    expect(payload).not.toHaveProperty("model");
    expect(payload["params"]).toEqual({ temperature: 0.2, retries: 1 });
  });

  test("points to the prompt as the place where provider and model are chosen", async () => {
    const view = renderScreen(mock());
    await waitFor(() => {
      if (!view.container.textContent?.includes("dd:extract")) throw new Error("not rendered yet");
    });
    expect(view.container.textContent).toContain("set on this step's prompt");
  });

  test("Save as Draft dispatches ai-pipeline:write:draft instead of set-policy", async () => {
    const writeSpy = mock();
    const view = renderScreen(writeSpy);
    await waitFor(() => {
      if (!view.container.textContent?.includes("dd:extract")) throw new Error("not rendered yet");
    });

    fireEvent.click(view.getByText("Save as Draft"));

    await waitFor(() => {
      if (writeSpy.mock.calls.length === 0) throw new Error("write not called yet");
    });

    const [type, payload] = writeSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(type).toBe("ai-pipeline:write:draft");
    expect(payload["stepKey"]).toBe("dd:extract");
  });
});

describe("PolicyEditorScreen — revision history", () => {
  const TWO_REVISIONS = {
    items: [
      { revision: 2, status: "draft", enabled: true },
      { revision: 1, status: "active", enabled: true },
    ],
    activeRevision: 1,
  };

  test("a step with more than one revision shows history with an Activate action on the non-active row", async () => {
    const view = renderScreen(mock(), TWO_REVISIONS);
    await waitFor(() => {
      if (!view.container.textContent?.includes("History")) throw new Error("not rendered yet");
    });
    view.getByTestId("row-2-action-activate");
    expect(view.queryByTestId("row-1-action-activate")).toBeNull();
  });

  test("clicking Activate on a draft revision dispatches ai-pipeline:write:activate with its revision number", async () => {
    const writeSpy = mock();
    const view = renderScreen(writeSpy, TWO_REVISIONS);
    await waitFor(() => {
      if (!view.container.textContent?.includes("History")) throw new Error("not rendered yet");
    });

    fireEvent.click(view.getByTestId("row-2-action-activate"));

    await waitFor(() => {
      if (writeSpy.mock.calls.length === 0) throw new Error("write not called yet");
    });

    const [type, payload] = writeSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(type).toBe("ai-pipeline:write:activate");
    expect(payload).toEqual({ stepKey: "dd:extract", revision: 2 });
  });

  test("a single never-activated draft still shows an Activate action (the fresh-step path)", async () => {
    const ONE_DRAFT = {
      items: [{ revision: 1, status: "draft", enabled: true }],
      activeRevision: null,
    };
    const view = renderScreen(mock(), ONE_DRAFT);
    await waitFor(() => {
      if (!view.container.textContent?.includes("History")) throw new Error("not rendered yet");
    });
    view.getByTestId("row-1-action-activate");
  });
});

describe("PolicyEditorScreen — unsaved input locks Activate", () => {
  const TWO_REVISIONS = {
    items: [
      { revision: 2, status: "draft", enabled: true },
      { revision: 1, status: "active", enabled: true },
    ],
    activeRevision: 1,
  };

  async function renderWithHistory(writeSpy: (type: string, payload: unknown) => void) {
    const view = renderScreen(writeSpy, TWO_REVISIONS);
    await waitFor(() => {
      if (!view.container.textContent?.includes("History")) throw new Error("not rendered yet");
    });
    const temperature = view.container.querySelector('[id="dd:extract.params.temperature"]');
    if (temperature === null) throw new Error("test fixture: temperature input missing");
    return { view, temperature };
  }

  test("an edited param hides Activate behind a save-first hint until the edit is undone", async () => {
    const { view, temperature } = await renderWithHistory(mock());

    fireEvent.change(temperature, { target: { value: "0.7" } });
    expect(view.queryByTestId("row-2-action-activate")).toBeNull();
    const hint = AI_PIPELINE_I18N["ai-pipeline:policy.history.saveFirst"]?.en;
    if (hint === undefined) throw new Error("test fixture: save-first text missing");
    expect(view.container.textContent).toContain(hint);

    fireEvent.change(temperature, { target: { value: "0.2" } });
    view.getByTestId("row-2-action-activate");
  });

  test("saving the edit as a draft frees Activate again", async () => {
    const writeSpy = mock();
    const { view, temperature } = await renderWithHistory(writeSpy);

    fireEvent.change(temperature, { target: { value: "0.7" } });
    fireEvent.click(view.getByText("Save as Draft"));

    await waitFor(() => {
      if (view.queryByTestId("row-2-action-activate") === null) throw new Error("still locked");
    });
    expect(writeSpy.mock.calls[0]?.[0]).toBe("ai-pipeline:write:draft");
  });

  test("an edited param counts as unsaved input for the leave guard until it is saved", async () => {
    const { view, temperature } = await renderWithHistory(mock());
    expect(hasUnsavedInput()).toBe(false);

    fireEvent.change(temperature, { target: { value: "0.7" } });
    expect(hasUnsavedInput()).toBe(true);

    fireEvent.click(view.getByText("Save as Draft"));
    await waitFor(() => expect(hasUnsavedInput()).toBe(false));
  });
});

describe("PolicyEditorScreen — typed input survives refetches", () => {
  const RETRIES_INPUT = '[id="dd:extract.params.retries"]';

  function renderWith(query: (type: string) => QueryResult, write: () => Promise<WriteResult>) {
    const dispatcher: Dispatcher = {
      ...makeDispatcher(mock()),
      query: (async (type: string) => query(type)) as Dispatcher["query"],
      write: write as Dispatcher["write"],
    };
    return render(<PolicyEditorScreen />, {
      wrapper: ({ children }: { readonly children: ReactNode }): ReactNode => (
        <LocaleProvider
          resolver={stubResolver}
          fallbackBundles={[kumikoDefaultTranslations, aiPipelineTranslations]}
        >
          <PrimitivesProvider value={defaultPrimitives}>
            <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
          </PrimitivesProvider>
        </LocaleProvider>
      ),
    });
  }

  const ok = (data: unknown): QueryResult => ({ isSuccess: true, data });
  const failed = (message: string): QueryResult => ({
    isSuccess: false,
    error: { code: "internal_error", httpStatus: 500, i18nKey: "errors.internal", message },
  });

  async function retriesInput(view: ReturnType<typeof render>): Promise<HTMLInputElement> {
    return waitFor(() => {
      const input = view.container.querySelector<HTMLInputElement>(RETRIES_INPUT);
      if (!input) throw new Error("not rendered yet");
      return input;
    });
  }

  test("input typed while Save is pending stays when the saved policy arrives", async () => {
    let temperature = 0.2;
    let finishSave: (() => void) | undefined;
    const view = renderWith(
      (type) => {
        if (type !== "ai-pipeline:query:policies") return ok(REVISIONS_RESPONSE);
        const step = POLICIES_RESPONSE.steps[0];
        return ok({
          steps: [{ ...step, policy: { enabled: true, params: { temperature, retries: 1 } } }],
        });
      },
      () =>
        new Promise<WriteResult>((resolve) => {
          finishSave = () => resolve({ isSuccess: true, data: {} });
        }),
    );
    const input = await retriesInput(view);
    fireEvent.click(view.getByText("Save"));
    fireEvent.change(input, { target: { value: "7" } });
    temperature = 0.5;
    await waitFor(() => {
      if (!finishSave) throw new Error("write not called yet");
    });
    finishSave?.();

    await waitFor(() => {
      expect(view.getByText("Save").closest("button")?.disabled).toBe(false);
    });
    expect((await retriesInput(view)).value).toBe("7");
  });

  test("a failed refetch shows the error above the cards and keeps typed input", async () => {
    let policiesCalls = 0;
    const view = renderWith(
      (type) => {
        if (type !== "ai-pipeline:query:policies") return ok(REVISIONS_RESPONSE);
        policiesCalls += 1;
        return policiesCalls === 1 ? ok(POLICIES_RESPONSE) : failed("connection lost");
      },
      async () => ({ isSuccess: true, data: {} }),
    );
    const input = await retriesInput(view);
    fireEvent.click(view.getByText("Save"));
    fireEvent.change(input, { target: { value: "7" } });

    await waitFor(() => {
      expect(view.container.textContent).toContain("connection lost");
    });
    expect((await retriesInput(view)).value).toBe("7");
  });

  test("a failing revisions query is shown instead of an empty history", async () => {
    const view = renderWith(
      (type) =>
        type === "ai-pipeline:query:policies" ? ok(POLICIES_RESPONSE) : failed("history broke"),
      async () => ({ isSuccess: true, data: {} }),
    );
    await waitFor(() => {
      expect(view.container.textContent).toContain("history broke");
    });
  });
});
