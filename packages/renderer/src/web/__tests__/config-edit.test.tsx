//
// Unit tests for the configEdit screen type. They cover paths that
// integration and E2E tests only exercise indirectly:
//   - Initial load via config:query:values and prefill from values[qn]
//   - customSubmit dispatches a separate config:write:set call for each
//     changed field, using the qualified key and scope
//   - Save-button disabling via controller.rebase after success
//   - Loading state while config:query:values is pending

import { describe, expect, mock, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { BatchResult, Command, QueryResult, WriteResult } from "../../headless/index.ts";
import {
  mountSecretScreen,
  renderSecretScreen,
  SECRET_MASK,
} from "./_config-edit-secret-helpers.tsx";
import {
  type MockBatchHandler,
  type MockDispatcherOptions,
  mountScreen,
  screen,
  waitFor,
} from "./test-utils.tsx";

function configScreen(
  id: string,
  configKeys: Record<string, string>,
  fields: Record<string, unknown>,
  variant?: "settings-list",
): ConfigEditScreenDefinition {
  return {
    id,
    type: "configEdit",
    scope: "tenant",
    configKeys,
    // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
    fields: fields as ConfigEditScreenDefinition["fields"],
    layout: {
      ...(variant !== undefined && { variant }),
      sections: [{ title: "Basics", fields: Object.keys(configKeys) }],
    },
  };
}

const siteKeys = {
  siteName: "demo:config:site-name",
  maxUploadMb: "demo:config:max-upload-mb",
};
const settingsScreen = configScreen("settings", siteKeys, {
  siteName: { type: "text", required: true },
  maxUploadMb: { type: "number" },
});

// A money field is a legitimate FieldDefinition although ConfigKeyType has no "money":
// the server side of a config key is always a bare scalar.
const moneyScreen = configScreen(
  "money-settings",
  { priceLimit: "demo:config:price-limit" },
  { priceLimit: { type: "money" } },
);

function mountDemo(
  definition: ConfigEditScreenDefinition,
  server: MockDispatcherOptions,
  otherScreens: readonly ConfigEditScreenDefinition[] = [],
) {
  return mountScreen(definition, {
    server,
    appFeatures: [],
    feature: { featureName: "demo", screens: otherScreens },
  });
}

const stored = (values: Record<string, unknown>, source?: "tenant-row") =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      { value, scope: "tenant", ...(source !== undefined && { source }) },
    ]),
  );

const level = (source: string, value: string, isActive: boolean) => ({
  source,
  label: source,
  value,
  isActive,
  hasValue: true,
});

function cascadeFor(value: string, fallback: string) {
  return {
    value,
    source: "tenant-row",
    levels: [level("tenant-row", value, true), level("default", fallback, false)],
  };
}

/** Answers the cascade query with `cascade`, every other query with `values`. */
const answer =
  (values: Record<string, unknown>, cascade: Record<string, unknown> = values) =>
  async (qn: string) => ({
    isSuccess: true as const,
    data: qn === "config:query:cascade" ? cascade : values,
  });

const okBatch = () =>
  mock<MockBatchHandler>(async () => ({ isSuccess: true as const, results: [] }));

const openForm = () => screen.findByTestId("render-edit-form");

function inputOf(field: string): HTMLInputElement {
  const input = screen.getByTestId(`field-${field}`).querySelector("input");
  if (!input) throw new Error(`expected ${field} input`);
  return input;
}

async function retype(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLInputElement,
  value: string,
): Promise<void> {
  await user.clear(input);
  await user.type(input, value);
}

const save = () => screen.getByTestId("render-edit-submit");

const setCommand = (key: string, value: unknown) => ({
  type: "config:write:set",
  payload: { key: `demo:config:${key}`, value, scope: "tenant" },
});
const resetCommand = (key: string) => ({
  type: "config:write:reset",
  payload: { key: `demo:config:${key}`, scope: "tenant" },
});

const acmeValues = stored({
  "demo:config:site-name": "Acme",
  "demo:config:max-upload-mb": 25,
});
const acmeOnly = stored({ "demo:config:site-name": "Acme" });
const acmeFromTenant = stored({ "demo:config:site-name": "Acme" }, "tenant-row");
const acmeCascade = { "demo:config:site-name": cascadeFor("Acme", "fallback") };

describe("KumikoScreen / configEdit", () => {
  test("loading state while config:query:values is pending", async () => {
    let resolveQuery: (value: QueryResult) => void = () => {};
    const queryPending = new Promise<QueryResult>((resolve) => {
      resolveQuery = resolve;
    });
    mountDemo(settingsScreen, { query: () => queryPending });

    screen.getByTestId("kumiko-screen-loading");

    // Resolve so the subscriber can unmount without an open-handle warning.
    resolveQuery({ isSuccess: true, data: {} });
    await waitFor(() => screen.queryByTestId("render-edit-form"));
  });

  test("loaded values pre-fill the form (string + numeric coercion)", async () => {
    mountDemo(settingsScreen, { query: answer(acmeValues) });

    await openForm();
    expect(inputOf("siteName").value).toBe("Acme");
    expect(inputOf("maxUploadMb").value).toBe("25");
  });

  test("dirty footer: counts changed fields, Discard restores the values client-side", async () => {
    const batchSpy = okBatch();
    mountDemo(settingsScreen, { query: answer(acmeValues), batch: batchSpy });
    const user = userEvent.setup();

    await openForm();
    const status = () => document.querySelector("[data-testid$='-unsaved']")?.textContent ?? "";
    expect(status()).toContain("No unsaved changes");
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();

    await retype(user, inputOf("siteName"), "Other");
    await retype(user, inputOf("maxUploadMb"), "30");
    expect(status()).toContain("2 unsaved changes");
    expect(save().textContent).toBe("Save changes");

    await user.click(screen.getByTestId("render-edit-discard"));
    expect(inputOf("siteName").value).toBe("Acme");
    expect(inputOf("maxUploadMb").value).toBe("25");
    expect(status()).toContain("No unsaved changes");
    expect(batchSpy).not.toHaveBeenCalled();
  });

  test("submit dispatches one /api/batch with one command per changed field", async () => {
    const batchSpy = okBatch();
    mountDemo(settingsScreen, { query: answer(acmeValues), batch: batchSpy });
    const user = userEvent.setup();
    await openForm();

    // Only siteName changes: the unchanged field must stay out of the batch.
    await retype(user, inputOf("siteName"), "Globex");
    await user.click(save());

    await waitFor(() => expect(batchSpy).toHaveBeenCalled());
    expect(batchSpy).toHaveBeenCalledTimes(1);
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([setCommand("site-name", "Globex")]);
  });

  describe("server validation errors from the batch", () => {
    const twoTextScreen = configScreen(
      "two-text",
      { firstName: "demo:config:first", secondName: "demo:config:second" },
      { firstName: { type: "text" }, secondName: { type: "text" } },
    );

    async function submitBothChanged(batchResult: BatchResult) {
      mountDemo(twoTextScreen, {
        query: answer(stored({ "demo:config:first": "a", "demo:config:second": "b" })),
        batch: async () => batchResult,
      });
      const user = userEvent.setup();
      await openForm();
      for (const fieldName of ["firstName", "secondName"]) {
        await retype(user, inputOf(fieldName), "changed");
      }
      await user.click(save());
    }

    const textOf = (field: string) => screen.getByTestId(`field-${field}`).textContent;

    test("pattern error from the failed command shows at its field, not in the banner", async () => {
      const fieldError = {
        path: "value",
        code: "invalid_format",
        i18nKey: "errors.validation.invalid_format",
        params: { pattern: "^[a-z]+$" },
      };
      await submitBothChanged({
        isSuccess: false,
        failedIndex: 1,
        results: [],
        error: {
          code: "validation_error",
          httpStatus: 400,
          i18nKey: "errors.validation.failed",
          message: "Invalid input.",
          details: { fields: [fieldError] },
        },
      });

      await waitFor(() => expect(textOf("secondName")).toContain("Invalid format."));
      expect(textOf("firstName")).not.toContain("Invalid format.");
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

      await screen.findByTestId("render-edit-form-error");
      expect(textOf("secondName")).not.toContain("Invalid format.");
    });
  });

  // The money field emits `{amount, currency}`; config:write:set only takes a scalar.
  test("money field submit unwraps {amount, currency} back to a bare number", async () => {
    const batchSpy = okBatch();
    mountDemo(moneyScreen, {
      query: answer(stored({ "demo:config:price-limit": 1299 })),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    await openForm();

    await retype(user, inputOf("priceLimit"), "15.00");
    await user.click(save());

    await waitFor(() => expect(batchSpy).toHaveBeenCalled());
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([setCommand("price-limit", 1500)]);
  });

  test("save-button disabled after successful submit (rebase fired)", async () => {
    mountDemo(settingsScreen, {
      query: answer(acmeOnly),
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const user = userEvent.setup();
    await openForm();

    await retype(user, inputOf("siteName"), "Globex");
    const submit = save() as HTMLButtonElement;
    await user.click(submit);

    await waitFor(() => expect(submit.disabled).toBe(true));
  });

  // The same appendix callback used to be passed as label and field appendix, so badge
  // and disclosure showed twice. Now the cascade below the input is the one status place.
  test("Source badge and standard disclosure appear exactly once per field", async () => {
    mountDemo(settingsScreen, { query: answer(acmeFromTenant, acmeCascade) });
    await openForm();
    const field = screen.getByTestId("field-siteName");

    await waitFor(() =>
      expect(field.querySelectorAll('[data-testid="config-cascade"]')).toHaveLength(1),
    );
    expect(field.querySelectorAll('[data-testid="config-source-badge"]')).toHaveLength(0);
    const label = field.querySelector("label");
    expect(label?.querySelector('[data-testid="config-source-badge"]')).toBeNull();
    expect(label?.querySelector('[data-testid="config-cascade"]')).toBeNull();
  });

  test("save refetches values + cascade, so the disclosure is up to date", async () => {
    const queryCalls: Record<string, number> = {};
    const query = answer(acmeFromTenant, acmeCascade);
    mountDemo(settingsScreen, {
      query: async (qn: string) => {
        queryCalls[qn] = (queryCalls[qn] ?? 0) + 1;
        return query(qn);
      },
      batch: async () => ({ isSuccess: true, results: [] }),
    });
    const user = userEvent.setup();
    await openForm();
    const cascadeBefore = queryCalls["config:query:cascade"] ?? 0;
    const valuesBefore = queryCalls["config:query:values"] ?? 0;

    await retype(user, inputOf("siteName"), "Globex");
    await user.click(save());

    await waitFor(() => {
      expect(queryCalls["config:query:cascade"] ?? 0).toBeGreaterThan(cascadeBefore);
    });
    expect(queryCalls["config:query:values"] ?? 0).toBeGreaterThan(valuesBefore);
  });

  test("cascade disclosure toggles the level panel open and closed", async () => {
    const cascade = cascadeFor("Acme", "fallback");
    const levels = [...cascade.levels, level("system-row", "platform", false)];
    mountDemo(settingsScreen, {
      query: answer(acmeFromTenant, { "demo:config:site-name": { ...cascade, levels } }),
    });
    const user = userEvent.setup();
    await openForm();
    const field = screen.getByTestId("field-siteName");
    await waitFor(() =>
      expect(field.querySelector('[data-testid="config-cascade"]')).not.toBeNull(),
    );

    // Collapsed: the inactive default level is not in the DOM.
    expect(screen.queryByText("fallback")).toBeNull();

    // The cascade sits after the input so inputs stay on one line.
    const input = field.querySelector("input");
    const disclosure = field.querySelector('[data-testid="config-cascade"]');
    if (!input || !disclosure) throw new Error("input or cascade missing");
    const position = input.compareDocumentPosition(disclosure);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const toggle = screen.getByRole("button", { name: "Show all levels" });
    await user.click(toggle);
    await waitFor(() => screen.getByText("fallback"));
    await user.click(toggle);
    await waitFor(() => expect(screen.queryByText("fallback")).toBeNull());
  });

  test("a changed field gets the changed marker, an untouched one does not", async () => {
    mountDemo(settingsScreen, { query: answer(acmeOnly) });
    const user = userEvent.setup();
    await openForm();

    expect(screen.queryByTestId("field-siteName-changed")).toBeNull();
    await user.type(inputOf("siteName"), "!");
    await screen.findByTestId("field-siteName-changed");
    expect(screen.queryByTestId("field-maxUploadMb-changed")).toBeNull();
  });

  test("fieldDescriptions render as help text under the label", async () => {
    const described = {
      ...settingsScreen,
      fieldDescriptions: { siteName: "Shown in the browser tab." },
    };
    mountDemo(described, { query: answer({}) });
    await openForm();

    expect(screen.getByTestId("field-siteName-description").textContent).toBe(
      "Shown in the browser tab.",
    );
    expect(screen.queryByTestId("field-maxUploadMb-description")).toBeNull();
  });

  test("a failed values query shows the error with a retry that refetches", async () => {
    let calls = 0;
    mountDemo(settingsScreen, {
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

    await screen.findByTestId("kumiko-screen-error");
    await user.click(screen.getByTestId("kumiko-screen-retry"));
    await openForm();
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
  });

  test("a failed refetch after saving keeps form and input and shows error + retry", async () => {
    let valuesCalls = 0;
    mountDemo(settingsScreen, {
      query: async (name: string) => {
        if (name !== "config:query:values") return { isSuccess: true, data: {} };
        valuesCalls += 1;
        if (valuesCalls === 1) return { isSuccess: true, data: acmeValues };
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
    await openForm();
    const siteInput = inputOf("siteName");
    await retype(user, siteInput, "Other");
    await user.click(save());

    await screen.findByTestId("kumiko-screen-error");
    screen.getByTestId("render-edit-form");
    const uploadInput = inputOf("maxUploadMb");
    await retype(user, uploadInput, "30");
    expect(uploadInput.value).toBe("30");
    expect(siteInput.value).toBe("Other");
    screen.getByTestId("kumiko-screen-retry");
  });
});

describe("KumikoScreen / configEdit bounds and row alignment", () => {
  const boundedScreen = configScreen("settings", siteKeys, {
    siteName: { type: "text", required: true },
    maxUploadMb: { type: "number", min: 1, max: 1000 },
  });

  test("a number above its max is rejected on the field and never written", async () => {
    const batchSpy = okBatch();
    mountDemo(boundedScreen, {
      query: answer(stored({ "demo:config:max-upload-mb": 25 })),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    await openForm();

    await retype(user, inputOf("maxUploadMb"), "5000");
    await user.click(save());

    await waitFor(() =>
      expect(screen.getByTestId("field-maxUploadMb").textContent).toContain("Must be 1000 or less"),
    );
    expect(batchSpy).not.toHaveBeenCalled();
  });

  test("a row with a below-control appendix aligns its cells to the top", async () => {
    const cascade = {
      value: "Acme",
      source: "tenant-row",
      levels: [level("tenant-row", "Acme", true)],
    };
    mountDemo(boundedScreen, { query: answer({}, { "demo:config:site-name": cascade }) });
    await openForm();
    const field = screen.getByTestId("field-siteName");

    await waitFor(() => expect(field.hasAttribute("data-appendix-below")).toBe(true));
    expect(screen.getByTestId("field-maxUploadMb").hasAttribute("data-appendix-below")).toBe(false);
    const row = field.closest('[class*="has-[[data-appendix-below]]:items-start"]');
    expect(row).not.toBeNull();
  });
});

describe("KumikoScreen / configEdit write-only secret keys", () => {
  const secretCommand = (type: string, value?: string) => ({
    type,
    payload: {
      key: "demo:config:api-key",
      ...(value !== undefined && { value }),
      scope: "system",
    },
  });

  test("a stored secret shows a set marker; Replace reveals an empty input", async () => {
    const { user } = await mountSecretScreen(true);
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
    expect(document.body.textContent).not.toContain(SECRET_MASK);
  });

  test("saving without touching the secret sends nothing", async () => {
    const { batchSpy, user, input } = await renderSecretScreen(true);

    await user.type(input, "x");
    await user.clear(input);
    await user.click(save());

    await waitFor(() => save());
    expect(batchSpy).not.toHaveBeenCalled();
  });

  test("a typed replacement is sent as a set", async () => {
    const { batchSpy, user, input } = await renderSecretScreen(true);

    await user.type(input, "sk_new_value");
    await user.click(save());

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([
      secretCommand("config:write:set", "sk_new_value"),
    ]);
  });

  test("after a successful save the typed secret is gone and the masked row is back", async () => {
    const { batchSpy, user, input } = await renderSecretScreen(true);

    await user.type(input, "sk_typed_plaintext");
    await user.click(save());

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    await screen.findByTestId("field-write-only-set-apiKey");
    expect(document.body.innerHTML).not.toContain("sk_typed_plaintext");
    expect(screen.getByTestId("field-apiKey").querySelector("input")).toBeNull();
  });

  test("removing the stored secret is sent as a reset", async () => {
    const { batchSpy, user } = await renderSecretScreen(true);

    await user.click(screen.getByRole("button", { name: "Remove stored value" }));
    await user.click(save());

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([secretCommand("config:write:reset")]);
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
  const limitScreen = configScreen(
    "limits",
    {
      siteName: "demo:config:site-name",
      limit: "demo:config:limit",
      retries: "demo:config:retries",
    },
    {
      siteName: { type: "text" },
      limit: { type: "number" },
      retries: { type: "number", default: 3 },
    },
  );

  async function renderLimitScreen(values: Record<string, unknown>) {
    const batchSpy = okBatch();
    mountDemo(limitScreen, { query: answer(stored(values)), batch: batchSpy });
    const user = userEvent.setup();
    await openForm();
    return { batchSpy, user };
  }

  async function expectSaved(
    { batchSpy, user }: Awaited<ReturnType<typeof renderLimitScreen>>,
    command: Command,
  ): Promise<void> {
    await user.click(save());
    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([command]);
  }

  test.each([
    ["without default and without stored value renders empty", "limit", ""],
    ["with a default and no stored value shows the default", "retries", "3"],
  ])("a number field %s", async (_name, field, value) => {
    await renderLimitScreen({});

    expect(inputOf(field).value).toBe(value);
  });

  test("saving another field sends no command for the untouched empty number", async () => {
    const view = await renderLimitScreen({});

    await view.user.type(inputOf("siteName"), "Globex");
    await expectSaved(view, setCommand("site-name", "Globex"));
  });

  test("an explicitly typed 0 is saved as a set; a stored 0 shows as 0", async () => {
    const view = await renderLimitScreen({});

    await view.user.type(inputOf("limit"), "0");
    await expectSaved(view, setCommand("limit", 0));

    document.body.innerHTML = "";
    await renderLimitScreen({ "demo:config:limit": 0 });
    expect(inputOf("limit").value).toBe("0");
  });

  test("clearing a stored number sends a reset for that key", async () => {
    const view = await renderLimitScreen({ "demo:config:limit": 25 });

    await view.user.clear(inputOf("limit"));
    await expectSaved(view, resetCommand("limit"));
  });

  test("clearing a stored money value sends a reset for that key", async () => {
    const batchSpy = okBatch();
    mountDemo(moneyScreen, {
      query: answer(stored({ "demo:config:price-limit": 1299 })),
      batch: batchSpy,
    });
    const user = userEvent.setup();
    await openForm();

    await user.clear(inputOf("priceLimit"));
    await expectSaved({ batchSpy, user }, resetCommand("price-limit"));
  });
});

describe("KumikoScreen / configEdit — tenant value shows in the control", () => {
  const layoutScreen = configScreen(
    "site-settings",
    { siteName: "demo:config:site-name", layout: "demo:config:layout" },
    {
      siteName: { type: "text" },
      layout: { type: "select", options: ["minimal", "centered", "wide"] },
    },
    "settings-list",
  );

  const layoutValues = stored(
    { "demo:config:site-name": "Acme", "demo:config:layout": "wide" },
    "tenant-row",
  );
  const layoutCascade = {
    "demo:config:site-name": cascadeFor("Acme", "Site"),
    "demo:config:layout": cascadeFor("wide", "centered"),
  };

  function mountSiteSettings({
    values = layoutValues,
    cascade = layoutCascade as Record<string, unknown>,
    writeResult = { isSuccess: true, data: null } as WriteResult<unknown>,
  } = {}) {
    const writes: { type: string; payload: unknown }[] = [];
    const queries: string[] = [];
    const batchSpy = okBatch();
    const query = answer(values, cascade);
    mountDemo(layoutScreen, {
      query: async (qn: string) => {
        queries.push(qn);
        return query(qn);
      },
      write: async (type: string, payload: unknown) => {
        writes.push({ type, payload });
        return writeResult;
      },
      batch: batchSpy,
    });
    return { writes, queries, batchSpy };
  }

  const siteNameOverride = (tenantValue: string, inheritedValue: string) => ({
    values: stored({ "demo:config:site-name": tenantValue }, "tenant-row"),
    cascade: { "demo:config:site-name": cascadeFor(tenantValue, inheritedValue) },
  });

  const checkedRadio = (field: string) =>
    screen.getByTestId(`field-${field}`).querySelector('[role="radio"][aria-checked="true"]')
      ?.textContent;

  async function findResetButton(): Promise<HTMLElement> {
    return waitFor(() => {
      const button = screen
        .getByTestId("field-siteName")
        .querySelector('[data-testid="config-cascade-reset"]');
      if (!(button instanceof HTMLElement)) throw new Error("reset not rendered yet");
      return button;
    });
  }

  test("a tenant value prefills text and select without opening the cascade", async () => {
    mountSiteSettings();
    await openForm();

    await waitFor(() =>
      expect(
        screen.getByTestId("field-siteName").querySelector('[data-testid="config-cascade"]'),
      ).toBeTruthy(),
    );
    expect(inputOf("siteName").value).toBe("Acme");
    expect(checkedRadio("layout")).toBe("wide");
  });

  test("switching to another config screen shows that screen's stored values", async () => {
    const otherScreen = configScreen(
      "other-settings",
      { tagline: "demo:config:tagline", mode: "demo:config:mode" },
      { tagline: { type: "text" }, mode: { type: "select", options: ["a", "b"] } },
      "settings-list",
    );
    const values = {
      ...layoutValues,
      ...stored({ "demo:config:tagline": "Hello", "demo:config:mode": "b" }, "tenant-row"),
    };
    const view = mountDemo(layoutScreen, { query: answer(values, {}) }, [otherScreen]);
    await openForm();

    view.update({ qn: "demo:screen:other-settings" });

    await screen.findByTestId("field-tagline");
    expect(inputOf("tagline").value).toBe("Hello");
    expect(checkedRadio("mode")).toBe("b");
  });

  test("reset only marks the field: nothing is written until Save sends the reset", async () => {
    const { writes, batchSpy } = mountSiteSettings();
    const user = userEvent.setup();
    const resetButton = await findResetButton();
    expect(resetButton.getAttribute("aria-label")).toBe("Reset to default");
    expect(resetButton.getAttribute("title")).toBe("Reset to default");
    expect(resetButton.textContent).toBe("");

    await user.click(resetButton);

    await waitFor(() => expect(inputOf("siteName").value).toBe("Site"));
    expect(writes).toEqual([]);
    expect(batchSpy).not.toHaveBeenCalled();

    await user.click(save());

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([resetCommand("site-name")]);
    expect(writes).toEqual([]);
  });

  test("typing after a reset saves the typed value instead of the reset", async () => {
    const { batchSpy } = mountSiteSettings(siteNameOverride("Acme", "Site"));
    const user = userEvent.setup();
    await user.click(await findResetButton());
    const input = inputOf("siteName");
    await waitFor(() => expect(input.value).toBe("Site"));

    await retype(user, input, "Beta");
    await user.click(save());

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([setCommand("site-name", "Beta")]);
  });

  test("a discarded reset is forgotten: typing the inherited value saves an own value", async () => {
    const { batchSpy } = mountSiteSettings(siteNameOverride("Acme", "Site"));
    const user = userEvent.setup();
    await user.click(await findResetButton());
    const input = inputOf("siteName");
    await waitFor(() => expect(input.value).toBe("Site"));

    await user.click(screen.getByTestId("render-edit-discard"));
    await waitFor(() => expect(input.value).toBe("Acme"));
    await retype(user, input, "Site");
    await user.click(save());

    await waitFor(() => expect(batchSpy).toHaveBeenCalledTimes(1));
    expect(batchSpy.mock.calls[0]?.[0]).toEqual([setCommand("site-name", "Site")]);
  });

  test("resetting an override that equals the inherited value removes the override", async () => {
    const { writes } = mountSiteSettings(siteNameOverride("Site", "Site"));
    const user = userEvent.setup();
    await user.click(await findResetButton());

    await waitFor(() => expect(writes).toEqual([resetCommand("site-name")]));
  });

  test("a refused immediate reset shows the error and reloads nothing", async () => {
    const error = { code: "access_denied", httpStatus: 403, i18nKey: "errors.access.denied" };
    const writeResult = { isSuccess: false, error: { ...error, message: "denied" } } as const;
    const { writes, queries } = mountSiteSettings({
      ...siteNameOverride("Site", "Site"),
      writeResult,
    });
    await userEvent.setup().click(await findResetButton());

    const banner = await screen.findByTestId("render-edit-form-error");
    expect(banner.textContent).toContain("You don't have permission to do this.");
    expect(writes).toHaveLength(1);
    // Only the read at render: a reload after the click would have landed by now.
    expect(queries.filter((qn) => qn === "config:query:cascade")).toHaveLength(1);
  });
});
