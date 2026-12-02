//
// Unit tests for the configEdit screen type. They cover paths that
// integration and E2E tests only exercise indirectly:
//   - Initial load via config:query:values and prefill from values[qn]
//   - customSubmit dispatches a separate config:write:set call for each
//     changed field, using the qualified key and scope
//   - Save-button disabling via controller.rebase after success
//   - Loading state while config:query:values is pending

import { describe, expect, type Mock, mock, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { BatchResult, Dispatcher, QueryResult, WriteResult } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import {
  createMockDispatcher,
  type MockBatchHandler,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const settingsScreen: ConfigEditScreenDefinition = {
  id: "settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: {
    siteName: "demo:config:site-name",
    maxUploadMb: "demo:config:max-upload-mb",
  },
  fields: {
    siteName: { type: "text", required: true },
    maxUploadMb: { type: "number" },
    // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
  } as ConfigEditScreenDefinition["fields"],
  layout: {
    sections: [{ title: "Basics", fields: ["siteName", "maxUploadMb"] }],
  },
};

// A money-typed field is a legitimate FieldDefinition (screen.fields reuses
// the entity field-shape, render-field.tsx money case)
// even though ConfigKeyType (write-helpers.ts) never carries "money" — the
// server side of a config key is always a bare scalar.
const moneySettingsScreen: ConfigEditScreenDefinition = {
  id: "money-settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: { priceLimit: "demo:config:price-limit" },
  fields: {
    priceLimit: { type: "money" },
    // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
  } as ConfigEditScreenDefinition["fields"],
  layout: { sections: [{ title: "Basics", fields: ["priceLimit"] }] },
};

const moneySchema: FeatureSchema = {
  featureName: "demo",
  entities: {},
  screens: [moneySettingsScreen],
};

const schema: FeatureSchema = {
  featureName: "demo",
  entities: {},
  screens: [settingsScreen],
};

describe("KumikoScreen / configEdit", () => {
  test("loading state while config:query:values is pending", async () => {
    let resolveQuery: (value: QueryResult) => void = () => {};
    const queryPending = new Promise<QueryResult>((resolve) => {
      resolveQuery = resolve;
    });
    const dispatcher: Dispatcher = createMockDispatcher({
      query: () => queryPending,
    });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    // While the query is pending, ConfigEditBody renders the loading banner
    // rather than a form or a prematurely empty field.
    screen.getByTestId("kumiko-screen-loading");

    // Cleanup: resolve the query so the useEffect subscriber can unmount
    // cleanly without an open-handle warning.
    resolveQuery({ isSuccess: true, data: {} });
    await waitFor(() => screen.queryByTestId("render-edit-form"));
  });

  test("loaded values pre-fill the form (string + numeric coercion)", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          "demo:config:site-name": { value: "Acme", scope: "tenant" },
          "demo:config:max-upload-mb": { value: 25, scope: "tenant" },
        },
      }),
    });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const siteInput = screen.getByTestId("field-siteName").querySelector("input");
    const maxInput = screen.getByTestId("field-maxUploadMb").querySelector("input");
    expect(siteInput?.value).toBe("Acme");
    expect(maxInput?.value).toBe("25");
  });

  test("dirty footer: counts changed fields, Discard restores the loaded values client-side", async () => {
    const batchSpy = mock<MockBatchHandler>(async () => ({
      isSuccess: true as const,
      results: [],
    }));
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          "demo:config:site-name": { value: "Acme", scope: "tenant" },
          "demo:config:max-upload-mb": { value: 25, scope: "tenant" },
        },
      }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const status = () => document.querySelector("[data-testid$='-unsaved']")?.textContent ?? "";
    expect(status()).toContain("No unsaved changes");
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();

    const siteInput = screen
      .getByTestId("field-siteName")
      .querySelector("input") as HTMLInputElement;
    const maxInput = screen
      .getByTestId("field-maxUploadMb")
      .querySelector("input") as HTMLInputElement;
    await user.clear(siteInput);
    await user.type(siteInput, "Other");
    await user.clear(maxInput);
    await user.type(maxInput, "30");
    expect(status()).toContain("2 unsaved changes");
    expect(screen.getByTestId("render-edit-submit").textContent).toBe("Save changes");

    await user.click(screen.getByTestId("render-edit-discard"));
    expect(
      (screen.getByTestId("field-siteName").querySelector("input") as HTMLInputElement).value,
    ).toBe("Acme");
    expect(
      (screen.getByTestId("field-maxUploadMb").querySelector("input") as HTMLInputElement).value,
    ).toBe("25");
    expect(status()).toContain("No unsaved changes");
    expect(batchSpy).not.toHaveBeenCalled();
  });

  test("out-of-bounds value shows the field message while typing; Save stays enabled and blocks on submit", async () => {
    const boundedScreen: ConfigEditScreenDefinition = {
      ...settingsScreen,
      fields: {
        siteName: { type: "text", required: true },
        maxUploadMb: { type: "number", min: 1, max: 1000 },
        // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
      } as ConfigEditScreenDefinition["fields"],
    };
    const boundedSchema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [boundedScreen],
    };
    const batchSpy = mock<MockBatchHandler>(async () => ({
      isSuccess: true as const,
      results: [],
    }));
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:max-upload-mb": { value: 25, scope: "tenant" } },
      }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={boundedSchema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const maxInput = screen
      .getByTestId("field-maxUploadMb")
      .querySelector("input") as HTMLInputElement;
    await user.clear(maxInput);
    await user.type(maxInput, "5000");
    const submit = screen.getByTestId("render-edit-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    // Message stands at the field right after typing, before any submit.
    expect(screen.getByTestId("field-maxUploadMb-errors").textContent).toBe(
      "Must be 1000 or less.",
    );
    await user.clear(maxInput);
    await user.type(maxInput, "0");
    expect(screen.getByTestId("field-maxUploadMb-errors").textContent).toBe("Must be at least 1.");
    await user.clear(maxInput);
    await user.type(maxInput, "5000");
    await user.click(submit);
    expect(batchSpy).not.toHaveBeenCalled();
  });

  test("submit dispatches one /api/batch with one command per changed field", async () => {
    const batchSpy = mock<MockBatchHandler>(
      async (_commands: ReadonlyArray<{ type: string; payload: unknown }>) => ({
        isSuccess: true as const,
        results: [],
      }),
    );
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          "demo:config:site-name": { value: "Acme", scope: "tenant" },
          "demo:config:max-upload-mb": { value: 25, scope: "tenant" },
        },
      }),
      batch: batchSpy,
    });

    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const siteInput = screen.getByTestId("field-siteName").querySelector("input");
    if (!siteInput) throw new Error("expected siteName input");

    // Changes ONLY siteName — the batch must contain exactly one command,
    // leaving the unchanged field out.
    await user.clear(siteInput);
    await user.type(siteInput, "Globex");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalled());
    expect(batchSpy).toHaveBeenCalledTimes(1);
    const commands = batchSpy.mock.calls[0]?.[0];
    if (!commands) throw new Error("batchSpy not called");
    expect(commands).toHaveLength(1);
    expect(commands[0]).toEqual({
      type: "config:write:set",
      payload: { key: "demo:config:site-name", value: "Globex", scope: "tenant" },
    });
  });

  describe("server validation errors from the batch", () => {
    const twoTextScreen: ConfigEditScreenDefinition = {
      id: "two-text",
      type: "configEdit",
      scope: "tenant",
      configKeys: { firstName: "demo:config:first", secondName: "demo:config:second" },
      fields: {
        firstName: { type: "text" },
        secondName: { type: "text" },
        // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
      } as ConfigEditScreenDefinition["fields"],
      layout: { sections: [{ title: "Basics", fields: ["firstName", "secondName"] }] },
    };
    const twoTextSchema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [twoTextScreen],
    };

    async function submitBothChanged(batchResult: BatchResult) {
      const dispatcher: Dispatcher = createMockDispatcher({
        query: async () => ({
          isSuccess: true,
          data: {
            "demo:config:first": { value: "a", scope: "tenant" },
            "demo:config:second": { value: "b", scope: "tenant" },
          },
        }),
        batch: async () => batchResult,
      });
      const user = userEvent.setup();
      render(
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen schema={twoTextSchema} qn="demo:screen:two-text" />
        </DispatcherProvider>,
      );
      await waitFor(() => screen.getByTestId("render-edit-form"));
      for (const fieldName of ["firstName", "secondName"]) {
        const input = screen.getByTestId(`field-${fieldName}`).querySelector("input");
        if (!input) throw new Error(`expected ${fieldName} input`);
        await user.clear(input);
        await user.type(input, "changed");
      }
      await user.click(screen.getByTestId("render-edit-submit"));
    }

    test("pattern error from the failed command shows at its field, not in the banner", async () => {
      await submitBothChanged({
        isSuccess: false,
        failedIndex: 1,
        results: [],
        error: {
          code: "validation_error",
          httpStatus: 400,
          i18nKey: "errors.validation.failed",
          message: "Invalid input.",
          details: {
            fields: [
              {
                path: "value",
                code: "invalid_format",
                i18nKey: "errors.validation.invalid_format",
                params: { pattern: "^[a-z]+$" },
              },
            ],
          },
        },
      });

      await waitFor(() =>
        expect(screen.getByTestId("field-secondName").textContent).toContain("Invalid format."),
      );
      expect(screen.getByTestId("field-firstName").textContent).not.toContain("Invalid format.");
      expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    });

    test("network failure (failedIndex -1, no details) still shows the banner", async () => {
      await submitBothChanged({
        isSuccess: false,
        failedIndex: -1,
        results: [],
        error: {
          code: "network_error",
          httpStatus: 0,
          i18nKey: "errors.network",
          message: "Failed to fetch",
        },
      });

      await waitFor(() => screen.getByTestId("render-edit-form-error"));
      expect(screen.getByTestId("field-secondName").textContent).not.toContain("Invalid format.");
    });
  });

  // RenderField's money case now always emits the
  // entityEdit `{amount, currency}` payload shape. A config key's server
  // value is always a bare scalar (ConfigKeyType has no "money" variant) —
  // customSubmit must unwrap back to `.amount` before dispatching, or the
  // batch's config:write:set value fails its `string | number | boolean`
  // schema entirely (regression guard for that unwrap).
  test("money field submit unwraps {amount, currency} back to a bare number", async () => {
    const batchSpy = mock<MockBatchHandler>(
      async (_commands: ReadonlyArray<{ type: string; payload: unknown }>) => ({
        isSuccess: true as const,
        results: [],
      }),
    );
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:price-limit": { value: 1299, scope: "tenant" } },
      }),
      batch: batchSpy,
    });

    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={moneySchema} qn="demo:screen:money-settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const priceInput = screen.getByTestId("field-priceLimit").querySelector("input");
    if (!priceInput) throw new Error("expected priceLimit input");

    await user.clear(priceInput);
    await user.type(priceInput, "15.00");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalled());
    const commands = batchSpy.mock.calls[0]?.[0];
    if (!commands) throw new Error("batchSpy not called");
    expect(commands).toHaveLength(1);
    expect(commands[0]).toEqual({
      type: "config:write:set",
      payload: { key: "demo:config:price-limit", value: 1500, scope: "tenant" },
    });
  });

  test("save-button disabled after successful submit (rebase fired)", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:site-name": { value: "Acme", scope: "tenant" } },
      }),
      batch: async () => ({
        isSuccess: true,
        results: [],
      }),
    });

    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const siteInput = screen.getByTestId("field-siteName").querySelector("input");
    if (!siteInput) throw new Error("expected siteName input");

    await user.clear(siteInput);
    await user.type(siteInput, "Globex");
    const submit = screen.getByTestId("render-edit-submit") as HTMLButtonElement;
    await user.click(submit);

    // After rebase, draft == server-snapshot and isUnchanged=true, so the
    // button is disabled. Without the customSubmit rebase wiring, this
    // state remained stale (regression guard).
    await waitFor(() => expect(submit.disabled).toBe(true));
  });

  // RenderEdit passed the same appendix callback as both labelAppendix and
  // fieldAppendix, so the badge and standard disclosure appeared twice,
  // before and after the input, on every settings screen with default values.
  test("Source badge and standard disclosure appear exactly once per field", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) => {
        if (qn === "config:query:cascade") {
          return {
            isSuccess: true,
            data: {
              "demo:config:site-name": {
                value: "Acme",
                source: "tenant-row",
                levels: [
                  {
                    source: "tenant-row",
                    label: "tenant-row",
                    value: "Acme",
                    isActive: true,
                    hasValue: true,
                  },
                  {
                    source: "default",
                    label: "default",
                    value: "fallback",
                    isActive: false,
                    hasValue: true,
                  },
                ],
              },
            },
          };
        }
        return {
          isSuccess: true,
          data: {
            "demo:config:site-name": { value: "Acme", scope: "tenant", source: "tenant-row" },
          },
        };
      },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const field = screen.getByTestId("field-siteName");
    await waitFor(() =>
      expect(field.querySelectorAll('[data-testid="config-cascade"]')).toHaveLength(1),
    );
    // Each field has one status location: the cascade disclosure below the
    // input shows the source and value. The former label badge was redundant
    // and was removed (user feedback: "2× Fehlt").
    expect(field.querySelectorAll('[data-testid="config-source-badge"]')).toHaveLength(0);
    const label = field.querySelector("label");
    expect(label?.querySelector('[data-testid="config-source-badge"]')).toBeNull();
    expect(label?.querySelector('[data-testid="config-cascade"]')).toBeNull();
  });

  // After "Save", the cascade disclosure showed the old value until a page
  // reload: customSubmit rebased only the form state (controller.rebase) but
  // did not refetch values or the cascade, unlike onReset.
  // After a successful save, both queries must run again.
  test("save refetches values + cascade — Disclosure is up to date after saving, not only after reloading", async () => {
    const queryCalls: Record<string, number> = {};
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) => {
        queryCalls[qn] = (queryCalls[qn] ?? 0) + 1;
        if (qn === "config:query:cascade") {
          return {
            isSuccess: true,
            data: {
              "demo:config:site-name": {
                value: "Acme",
                source: "tenant-row",
                levels: [
                  {
                    source: "tenant-row",
                    label: "tenant-row",
                    value: "Acme",
                    isActive: true,
                    hasValue: true,
                  },
                  {
                    source: "default",
                    label: "default",
                    value: "fallback",
                    isActive: false,
                    hasValue: true,
                  },
                ],
              },
            },
          };
        }
        return {
          isSuccess: true,
          data: {
            "demo:config:site-name": { value: "Acme", scope: "tenant", source: "tenant-row" },
          },
        };
      },
      batch: async () => ({ isSuccess: true, results: [] }),
    });

    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const cascadeBefore = queryCalls["config:query:cascade"] ?? 0;
    const valuesBefore = queryCalls["config:query:values"] ?? 0;

    const siteInput = screen.getByTestId("field-siteName").querySelector("input");
    if (!siteInput) throw new Error("expected siteName input");
    await user.clear(siteInput);
    await user.type(siteInput, "Globex");
    await user.click(screen.getByTestId("render-edit-submit"));

    // Without the refetch in customSubmit, both counts remain unchanged (failure).
    await waitFor(() => {
      expect(queryCalls["config:query:cascade"] ?? 0).toBeGreaterThan(cascadeBefore);
    });
    expect(queryCalls["config:query:values"] ?? 0).toBeGreaterThan(valuesBefore);
  });

  // The cascade disclosure button (below the input) opens and closes
  // the level panel; the open/close cycle is pinned here as an interaction.
  test("cascade disclosure toggles the level panel open and closed", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) => {
        if (qn === "config:query:cascade") {
          return {
            isSuccess: true,
            data: {
              "demo:config:site-name": {
                value: "Acme",
                source: "tenant-row",
                levels: [
                  {
                    source: "tenant-row",
                    label: "tenant-row",
                    value: "Acme",
                    isActive: true,
                    hasValue: true,
                  },
                  {
                    source: "default",
                    label: "default",
                    value: "fallback",
                    isActive: false,
                    hasValue: true,
                  },
                  {
                    source: "system-row",
                    label: "system-row",
                    value: "platform",
                    isActive: false,
                    hasValue: true,
                  },
                ],
              },
            },
          };
        }
        return {
          isSuccess: true,
          data: {
            "demo:config:site-name": { value: "Acme", scope: "tenant", source: "tenant-row" },
          },
        };
      },
    });

    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const field = screen.getByTestId("field-siteName");
    await waitFor(() =>
      expect(field.querySelector('[data-testid="config-cascade"]')).not.toBeNull(),
    );

    // collapsed: panel is absent → the inactive default level ("fallback")
    // is not in the DOM (the trigger only shows the active value "Acme").
    expect(screen.queryByText("fallback")).toBeNull();

    // below-control: the cascade sits after the input so inputs stay on one line.
    const input = field.querySelector("input");
    const cascade = field.querySelector('[data-testid="config-cascade"]');
    if (!input || !cascade) throw new Error("input or cascade missing");
    expect(input.compareDocumentPosition(cascade) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const toggle = screen.getByRole("button", { name: "Show all levels" });

    // open → panel renders all levels incl. the inactive default value
    await user.click(toggle);
    await waitFor(() => screen.getByText("fallback"));

    // close → panel gone again
    await user.click(toggle);
    await waitFor(() => expect(screen.queryByText("fallback")).toBeNull());
  });

  test("a changed field gets the changed marker, an untouched one does not", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:site-name": { value: "Acme", scope: "tenant" } },
      }),
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.queryByTestId("field-siteName-changed")).toBeNull();
    const siteInput = screen.getByTestId("field-siteName").querySelector("input");
    if (!siteInput) throw new Error("site name input not found");
    await user.type(siteInput, "!");
    await waitFor(() => screen.getByTestId("field-siteName-changed"));
    expect(screen.queryByTestId("field-maxUploadMb-changed")).toBeNull();
  });

  test("fieldDescriptions render as help text under the label", async () => {
    const describedSchema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [
        { ...settingsScreen, fieldDescriptions: { siteName: "Shown in the browser tab." } },
      ],
    };
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: {} }),
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={describedSchema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.getByTestId("field-siteName-description").textContent).toBe(
      "Shown in the browser tab.",
    );
    expect(screen.queryByTestId("field-maxUploadMb-description")).toBeNull();
  });

  test("a failed values query shows the error with a retry that refetches", async () => {
    let calls = 0;
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            isSuccess: false,
            error: { code: "BOOM", httpStatus: 500, i18nKey: "errors.boom", message: "boom" },
          };
        }
        return { isSuccess: true, data: {} };
      },
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("kumiko-screen-error"));
    await user.click(screen.getByTestId("kumiko-screen-retry"));
    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
  });

  test("a failed refetch after saving keeps the form and its input and shows the error with retry", async () => {
    let valuesCalls = 0;
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (name: string) => {
        if (name !== "config:query:values") return { isSuccess: true, data: {} };
        valuesCalls += 1;
        if (valuesCalls === 1) {
          return {
            isSuccess: true,
            data: {
              "demo:config:site-name": { value: "Acme", scope: "tenant" },
              "demo:config:max-upload-mb": { value: 25, scope: "tenant" },
            },
          };
        }
        return {
          isSuccess: false,
          error: {
            code: "network_error",
            httpStatus: 0,
            i18nKey: "kumiko.errors.network",
            message: "offline",
          },
        };
      },
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const siteInput = screen.getByTestId("field-siteName").querySelector("input");
    if (!siteInput) throw new Error("expected siteName input");
    await user.clear(siteInput);
    await user.type(siteInput, "Other");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => screen.getByTestId("kumiko-screen-error"));
    screen.getByTestId("render-edit-form");
    const uploadInput = screen.getByTestId("field-maxUploadMb").querySelector("input");
    if (!uploadInput) throw new Error("expected maxUploadMb input");
    await user.clear(uploadInput);
    await user.type(uploadInput, "30");
    expect(uploadInput.value).toBe("30");
    expect(siteInput.value).toBe("Other");
    screen.getByTestId("kumiko-screen-retry");
  });
});

describe("KumikoScreen / configEdit bounds and row alignment", () => {
  const boundedScreen: ConfigEditScreenDefinition = {
    ...settingsScreen,
    fields: {
      siteName: { type: "text", required: true },
      maxUploadMb: { type: "number", min: 1, max: 1000 },
      // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
    } as ConfigEditScreenDefinition["fields"],
  };
  const boundedSchema: FeatureSchema = {
    featureName: "demo",
    entities: {},
    screens: [boundedScreen],
  };

  test("a number above its max is rejected on the field and never written", async () => {
    const batchSpy = mock<MockBatchHandler>(
      async (_commands: ReadonlyArray<{ type: string; payload: unknown }>) => ({
        isSuccess: true as const,
        results: [],
      }),
    );
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:max-upload-mb": { value: 25, scope: "tenant" } },
      }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={boundedSchema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const input = screen.getByTestId("field-maxUploadMb").querySelector("input");
    if (!input) throw new Error("max upload input not found");
    await user.clear(input);
    await user.type(input, "5000");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() =>
      expect(screen.getByTestId("field-maxUploadMb").textContent).toContain("Must be 1000 or less"),
    );
    expect(batchSpy).not.toHaveBeenCalled();
  });

  test("a row with a below-control appendix aligns its cells to the top", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) =>
        qn === "config:query:cascade"
          ? {
              isSuccess: true,
              data: {
                "demo:config:site-name": {
                  value: "Acme",
                  source: "tenant-row",
                  levels: [
                    {
                      source: "tenant-row",
                      label: "tenant-row",
                      value: "Acme",
                      isActive: true,
                      hasValue: true,
                    },
                  ],
                },
              },
            }
          : { isSuccess: true, data: {} },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={boundedSchema} qn="demo:screen:settings" />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    const field = screen.getByTestId("field-siteName");
    await waitFor(() => expect(field.hasAttribute("data-appendix-below")).toBe(true));
    expect(screen.getByTestId("field-maxUploadMb").hasAttribute("data-appendix-below")).toBe(false);
    const row = field.closest('[class*="has-[[data-appendix-below]]:items-start"]');
    expect(row).not.toBeNull();
  });
});

describe("KumikoScreen / configEdit write-only secret keys", () => {
  const MASK = "••••••";
  const secretScreen: ConfigEditScreenDefinition = {
    id: "secrets-settings",
    type: "configEdit",
    scope: "system",
    configKeys: { apiKey: "demo:config:api-key" },
    fields: {
      apiKey: { type: "text", writeOnly: true },
      // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
    } as ConfigEditScreenDefinition["fields"],
    layout: { sections: [{ title: "Secrets", fields: ["apiKey"] }] },
  };
  const secretSchema: FeatureSchema = {
    featureName: "demo",
    entities: {},
    screens: [secretScreen],
  };

  async function renderSecretScreen(stored: boolean, source = "system-row") {
    const batchSpy = mock<MockBatchHandler>(
      async (_commands: ReadonlyArray<{ type: string; payload: unknown }>) => ({
        isSuccess: true as const,
        results: [],
      }),
    );
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: stored ? { "demo:config:api-key": { value: MASK, scope: "system", source } } : {},
      }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={secretSchema} qn="demo:screen:secrets-settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    if (stored && source === "system-row")
      await user.click(await screen.findByTestId("field-write-only-replace-apiKey"));
    const input = screen.getByTestId("field-apiKey").querySelector("input");
    if (!input) throw new Error("expected apiKey input");
    return { batchSpy, user, input };
  }

  test("a stored secret shows a set marker with Replace, and Replace reveals an empty input", async () => {
    const user = userEvent.setup();
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:api-key": { value: MASK, scope: "system", source: "system-row" } },
      }),
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={secretSchema} qn="demo:screen:secrets-settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const marker = await screen.findByTestId("field-write-only-set-apiKey");
    expect(marker.textContent).toBe("•••••••••• set");
    expect(screen.getByTestId("field-apiKey").querySelector("input")).toBeNull();
    await user.click(screen.getByTestId("field-write-only-replace-apiKey"));
    const input = screen.getByTestId("field-apiKey").querySelector("input");
    expect(input?.value).toBe("");
  });

  test("after Replace the input is empty with the keep-placeholder", async () => {
    const { input } = await renderSecretScreen(true);

    expect(input.value).toBe("");
    expect(input.placeholder).toBe("Set — leave empty to keep it");
    expect(document.body.textContent).not.toContain(MASK);
  });

  test("the input revealed by Replace carries a lock icon", async () => {
    const { input } = await renderSecretScreen(true);
    expect(input.closest("[data-testid=field-apiKey]")?.querySelector("svg")).not.toBeNull();
  });

  test("the set marker carries a lock icon", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:api-key": { value: MASK, scope: "system", source: "system-row" } },
      }),
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={secretSchema} qn="demo:screen:secrets-settings" />
      </DispatcherProvider>,
    );
    const marker = await screen.findByTestId("field-write-only-set-apiKey");
    expect(marker.parentElement?.querySelector("svg")).not.toBeNull();
  });

  test("typing keeps the same focused input element and its value", async () => {
    const { user, input } = await renderSecretScreen(true);
    await user.type(input, "abc");
    const after = screen.getByTestId("field-apiKey").querySelector("input");
    expect(after).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("abc");
  });

  test("saving without touching the secret sends nothing", async () => {
    const { batchSpy, user, input } = await renderSecretScreen(true);

    await user.type(input, "x");
    await user.clear(input);
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => screen.getByTestId("render-edit-submit"));
    expect(batchSpy).not.toHaveBeenCalled();
  });

  test("a typed replacement is sent as a set", async () => {
    const { batchSpy, user, input } = await renderSecretScreen(true);

    await user.type(input, "sk_new_value");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      {
        type: "config:write:set",
        payload: { key: "demo:config:api-key", value: "sk_new_value", scope: "system" },
      },
    ]);
  });

  test("after a successful save the typed secret is gone from the form and the masked row is back", async () => {
    const { batchSpy, user, input } = await renderSecretScreen(true);

    await user.type(input, "sk_typed_plaintext");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    await screen.findByTestId("field-write-only-set-apiKey");
    expect(document.body.innerHTML).not.toContain("sk_typed_plaintext");
    expect(screen.getByTestId("field-apiKey").querySelector("input")).toBeNull();
  });

  test("removing the stored secret is sent as a reset", async () => {
    const { batchSpy, user } = await renderSecretScreen(true);

    await user.click(screen.getByRole("button", { name: "Remove stored value" }));
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      { type: "config:write:reset", payload: { key: "demo:config:api-key", scope: "system" } },
    ]);
  });

  test("a value inherited from another scope does not count as set here", async () => {
    const { input } = await renderSecretScreen(true, "app-override");

    expect(input.value).toBe("");
    expect(input.placeholder).toBe("");
    expect(screen.queryByRole("button", { name: "Remove stored value" })).toBeNull();
  });

  test("an unset secret starts empty without the set placeholder", async () => {
    const { input } = await renderSecretScreen(false);

    expect(input.value).toBe("");
    expect(input.placeholder).toBe("");
  });
});

describe("KumikoScreen / configEdit empty number fields", () => {
  const limitScreen: ConfigEditScreenDefinition = {
    id: "limits",
    type: "configEdit",
    scope: "tenant",
    configKeys: {
      siteName: "demo:config:site-name",
      limit: "demo:config:limit",
      retries: "demo:config:retries",
    },
    fields: {
      siteName: { type: "text" },
      limit: { type: "number" },
      retries: { type: "number", default: 3 },
      // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
    } as ConfigEditScreenDefinition["fields"],
    layout: { sections: [{ title: "Limits", fields: ["siteName", "limit", "retries"] }] },
  };
  const limitSchema: FeatureSchema = { featureName: "demo", entities: {}, screens: [limitScreen] };

  async function renderLimitScreen(stored: Record<string, unknown>) {
    const batchSpy = mock<MockBatchHandler>(
      async (_commands: ReadonlyArray<{ type: string; payload: unknown }>) => ({
        isSuccess: true as const,
        results: [],
      }),
    );
    const data = Object.fromEntries(
      Object.entries(stored).map(([key, value]) => [key, { value, scope: "tenant" }]),
    );
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={limitSchema} qn="demo:screen:limits" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const inputOf = (field: string): HTMLInputElement => {
      const input = screen.getByTestId(`field-${field}`).querySelector("input");
      if (!input) throw new Error(`expected ${field} input`);
      return input;
    };
    return { batchSpy, user, inputOf };
  }

  test("a number field without default and without stored value renders empty", async () => {
    const { inputOf } = await renderLimitScreen({});

    expect(inputOf("limit").value).toBe("");
  });

  test("saving another field sends no command for the untouched empty number", async () => {
    const { batchSpy, user, inputOf } = await renderLimitScreen({});

    await user.type(inputOf("siteName"), "Globex");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      {
        type: "config:write:set",
        payload: { key: "demo:config:site-name", value: "Globex", scope: "tenant" },
      },
    ]);
  });

  test("an explicitly typed 0 is saved as a set; a stored 0 shows as 0", async () => {
    const { batchSpy, user, inputOf } = await renderLimitScreen({});

    await user.type(inputOf("limit"), "0");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      {
        type: "config:write:set",
        payload: { key: "demo:config:limit", value: 0, scope: "tenant" },
      },
    ]);

    document.body.innerHTML = "";
    const reloaded = await renderLimitScreen({ "demo:config:limit": 0 });
    expect(reloaded.inputOf("limit").value).toBe("0");
  });

  test("a number field with a default and no stored value shows the default", async () => {
    const { inputOf } = await renderLimitScreen({});

    expect(inputOf("retries").value).toBe("3");
  });

  test("clearing a stored number sends a reset for that key", async () => {
    const { batchSpy, user, inputOf } = await renderLimitScreen({ "demo:config:limit": 25 });

    await user.clear(inputOf("limit"));
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      { type: "config:write:reset", payload: { key: "demo:config:limit", scope: "tenant" } },
    ]);
  });

  test("clearing a stored money value sends a reset for that key", async () => {
    const batchSpy = mock<MockBatchHandler>(
      async (_commands: ReadonlyArray<{ type: string; payload: unknown }>) => ({
        isSuccess: true as const,
        results: [],
      }),
    );
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { "demo:config:price-limit": { value: 1299, scope: "tenant" } },
      }),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={moneySchema} qn="demo:screen:money-settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    const priceInput = screen.getByTestId("field-priceLimit").querySelector("input");
    if (!priceInput) throw new Error("expected priceLimit input");

    await user.clear(priceInput);
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      { type: "config:write:reset", payload: { key: "demo:config:price-limit", scope: "tenant" } },
    ]);
  });
});

describe("KumikoScreen / configEdit — tenant value shows in the control", () => {
  const layoutScreen: ConfigEditScreenDefinition = {
    id: "site-settings",
    type: "configEdit",
    scope: "tenant",
    configKeys: {
      siteName: "demo:config:site-name",
      layout: "demo:config:layout",
    },
    fields: {
      siteName: { type: "text" },
      layout: { type: "select", options: ["minimal", "centered", "wide"] },
      // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
    } as ConfigEditScreenDefinition["fields"],
    layout: {
      variant: "settings-list",
      sections: [{ title: "Site", fields: ["siteName", "layout"] }],
    },
  };
  const layoutSchema: FeatureSchema = {
    featureName: "demo",
    entities: {},
    screens: [layoutScreen],
  };

  function cascadeFor(value: string, fallback: string) {
    return {
      value,
      source: "tenant-row",
      levels: [
        { source: "tenant-row", label: "tenant-row", value, isActive: true, hasValue: true },
        { source: "default", label: "default", value: fallback, isActive: false, hasValue: true },
      ],
    };
  }

  test("a set tenant value prefills the text input and marks the select option without opening the cascade", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) => {
        if (qn === "config:query:cascade") {
          return {
            isSuccess: true,
            data: {
              "demo:config:site-name": cascadeFor("Acme", "Site"),
              "demo:config:layout": cascadeFor("wide", "centered"),
            },
          };
        }
        return {
          isSuccess: true,
          data: {
            "demo:config:site-name": { value: "Acme", scope: "tenant", source: "tenant-row" },
            "demo:config:layout": { value: "wide", scope: "tenant", source: "tenant-row" },
          },
        };
      },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={layoutSchema} qn="demo:screen:site-settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    await waitFor(() =>
      expect(
        screen.getByTestId("field-siteName").querySelector('[data-testid="config-cascade"]'),
      ).toBeTruthy(),
    );
    expect(screen.getByTestId("field-siteName").querySelector("input")?.value).toBe("Acme");
    const wide = screen
      .getByTestId("field-layout")
      .querySelector('[role="radio"][aria-checked="true"]');
    expect(wide?.textContent).toBe("wide");
  });

  test("switching to another config screen shows that screen's stored values, not the previous form state", async () => {
    const otherScreen: ConfigEditScreenDefinition = {
      id: "other-settings",
      type: "configEdit",
      scope: "tenant",
      configKeys: { tagline: "demo:config:tagline", mode: "demo:config:mode" },
      fields: {
        tagline: { type: "text" },
        mode: { type: "select", options: ["a", "b"] },
        // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
      } as ConfigEditScreenDefinition["fields"],
      layout: {
        variant: "settings-list",
        sections: [{ title: "Other", fields: ["tagline", "mode"] }],
      },
    };
    const twoScreenSchema: FeatureSchema = {
      featureName: "demo",
      entities: {},
      screens: [layoutScreen, otherScreen],
    };
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) => {
        if (qn === "config:query:cascade") return { isSuccess: true, data: {} };
        return {
          isSuccess: true,
          data: {
            "demo:config:site-name": { value: "Acme", scope: "tenant", source: "tenant-row" },
            "demo:config:layout": { value: "wide", scope: "tenant", source: "tenant-row" },
            "demo:config:tagline": { value: "Hello", scope: "tenant", source: "tenant-row" },
            "demo:config:mode": { value: "b", scope: "tenant", source: "tenant-row" },
          },
        };
      },
    });
    const view = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={twoScreenSchema} qn="demo:screen:site-settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    view.rerender(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={twoScreenSchema} qn="demo:screen:other-settings" />
      </DispatcherProvider>,
    );
    await waitFor(() => screen.getByTestId("field-tagline"));
    expect(screen.getByTestId("field-tagline").querySelector("input")?.value).toBe("Hello");
    expect(
      screen.getByTestId("field-mode").querySelector('[role="radio"][aria-checked="true"]')
        ?.textContent,
    ).toBe("b");
  });

  test("reset only marks the field: the inherited value shows, nothing is written until Save sends the reset", async () => {
    const writes: string[] = [];
    const batchSpy = mock<MockBatchHandler>(async () => ({
      isSuccess: true as const,
      results: [],
    }));
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) => {
        if (qn === "config:query:cascade") {
          return {
            isSuccess: true,
            data: {
              "demo:config:site-name": cascadeFor("Acme", "Site"),
              "demo:config:layout": cascadeFor("wide", "centered"),
            },
          };
        }
        return {
          isSuccess: true,
          data: {
            "demo:config:site-name": { value: "Acme", scope: "tenant", source: "tenant-row" },
            "demo:config:layout": { value: "wide", scope: "tenant", source: "tenant-row" },
          },
        };
      },
      write: async (type: string) => {
        writes.push(type);
        return { isSuccess: true, data: null };
      },
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={layoutSchema} qn="demo:screen:site-settings" />
      </DispatcherProvider>,
    );
    const siteField = await waitFor(() => {
      const field = screen.getByTestId("field-siteName");
      if (field.querySelector('[data-testid="config-cascade-reset"]') === null) {
        throw new Error("reset not rendered yet");
      }
      return field;
    });
    const resetButton = siteField.querySelector('[data-testid="config-cascade-reset"]');
    if (!(resetButton instanceof HTMLElement)) throw new Error("reset button missing");

    await user.click(resetButton);

    await waitFor(() => expect(siteField.querySelector("input")?.value).toBe("Site"));
    expect(writes).toEqual([]);
    expect(batchSpy).not.toHaveBeenCalled();

    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      { type: "config:write:reset", payload: { key: "demo:config:site-name", scope: "tenant" } },
    ]);
    expect(writes).toEqual([]);
  });

  test("typing after a reset saves the typed value instead of the reset", async () => {
    const batchSpy = mock<MockBatchHandler>(async () => ({
      isSuccess: true as const,
      results: [],
    }));
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) => {
        if (qn === "config:query:cascade") {
          return {
            isSuccess: true,
            data: { "demo:config:site-name": cascadeFor("Acme", "Site") },
          };
        }
        return {
          isSuccess: true,
          data: {
            "demo:config:site-name": { value: "Acme", scope: "tenant", source: "tenant-row" },
          },
        };
      },
      batch: batchSpy,
    });
    const user = userEvent.setup();
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={layoutSchema} qn="demo:screen:site-settings" />
      </DispatcherProvider>,
    );
    const resetButton = await waitFor(() => {
      const button = screen
        .getByTestId("field-siteName")
        .querySelector('[data-testid="config-cascade-reset"]');
      if (!(button instanceof HTMLElement)) throw new Error("reset not rendered yet");
      return button;
    });
    await user.click(resetButton);
    const input = screen.getByTestId("field-siteName").querySelector("input");
    if (!input) throw new Error("siteName input missing");
    await waitFor(() => expect(input.value).toBe("Site"));

    await user.clear(input);
    await user.type(input, "Beta");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      {
        type: "config:write:set",
        payload: { key: "demo:config:site-name", value: "Beta", scope: "tenant" },
      },
    ]);
  });

  function renderSiteNameOverride(
    tenantValue: string,
    inheritedValue: string,
    writeResult: WriteResult<unknown> = { isSuccess: true, data: null },
  ): {
    readonly writes: { type: string; payload: unknown }[];
    readonly batchSpy: Mock<MockBatchHandler>;
    readonly queries: string[];
  } {
    const writes: { type: string; payload: unknown }[] = [];
    const queries: string[] = [];
    const batchSpy = mock<MockBatchHandler>(async () => ({
      isSuccess: true as const,
      results: [],
    }));
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async (qn: string) => {
        queries.push(qn);
        if (qn === "config:query:cascade") {
          return {
            isSuccess: true,
            data: { "demo:config:site-name": cascadeFor(tenantValue, inheritedValue) },
          };
        }
        return {
          isSuccess: true,
          data: {
            "demo:config:site-name": { value: tenantValue, scope: "tenant", source: "tenant-row" },
          },
        };
      },
      write: async (type: string, payload: unknown) => {
        writes.push({ type, payload });
        return writeResult;
      },
      batch: batchSpy,
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={layoutSchema} qn="demo:screen:site-settings" />
      </DispatcherProvider>,
    );
    return { writes, batchSpy, queries };
  }

  async function clickSiteNameReset(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    const resetButton = await waitFor(() => {
      const button = screen
        .getByTestId("field-siteName")
        .querySelector('[data-testid="config-cascade-reset"]');
      if (!(button instanceof HTMLElement)) throw new Error("reset not rendered yet");
      return button;
    });
    await user.click(resetButton);
  }

  test("a discarded reset is forgotten: typing the inherited value later saves it as the tenant's own", async () => {
    const { batchSpy } = renderSiteNameOverride("Acme", "Site");
    const user = userEvent.setup();
    await clickSiteNameReset(user);
    const input = screen.getByTestId("field-siteName").querySelector("input");
    if (!input) throw new Error("siteName input missing");
    await waitFor(() => expect(input.value).toBe("Site"));

    await user.click(screen.getByTestId("render-edit-discard"));
    await waitFor(() => expect(input.value).toBe("Acme"));
    await user.clear(input);
    await user.type(input, "Site");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      {
        type: "config:write:set",
        payload: { key: "demo:config:site-name", value: "Site", scope: "tenant" },
      },
    ]);
  });

  test("resetting an override that equals the inherited value removes the override", async () => {
    const { writes } = renderSiteNameOverride("Site", "Site");
    const user = userEvent.setup();
    await clickSiteNameReset(user);

    await waitFor(() =>
      expect(writes).toEqual([
        { type: "config:write:reset", payload: { key: "demo:config:site-name", scope: "tenant" } },
      ]),
    );
  });

  test("a refused immediate reset shows the error like a refused save and reloads nothing", async () => {
    const error = { code: "access_denied", httpStatus: 403, i18nKey: "errors.access.denied" };
    const refused = { isSuccess: false, error: { ...error, message: "denied" } } as const;
    const { writes, queries } = renderSiteNameOverride("Site", "Site", refused);
    await clickSiteNameReset(userEvent.setup());
    const banner = await screen.findByTestId("render-edit-form-error");
    expect(banner.textContent).toContain("You don't have permission to do this.");
    expect(writes).toHaveLength(1);
    // Only the read at render: a reload after the click would have landed by now.
    expect(queries.filter((qn) => qn === "config:query:cascade")).toHaveLength(1);
  });
});
