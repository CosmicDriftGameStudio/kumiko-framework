// The configEdit form: loading, saving one batch of changed keys, validation, failures.
import { describe, expect, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import type { QueryResult } from "../../headless/index.ts";
import {
  type ActionNotice,
  ActionNoticeProvider,
  DispatcherProvider,
  KumikoScreen,
} from "../../index.ts";
import {
  byKey,
  type ConfigSetup,
  configScreen,
  level,
  mountConfig,
  openForm,
  resetCommand,
  save,
  saveButton,
  saveWith,
  setCommand,
  showConfig,
  shownIn,
} from "./_config-edit-stage.tsx";
import {
  act,
  click,
  createMockDispatcher,
  inputOf,
  render,
  screen,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

const settings = configScreen({
  siteName: { type: "text", required: true },
  maxUploadMb: { type: "number", min: 1, max: 1000 },
});
const acme = { siteName: "Acme", maxUploadMb: 25 };
const errorsOf = (field: string) => screen.queryByTestId(`field-${field}-errors`)?.textContent;
const failure = (code: string, i18nKey: string) => ({
  isSuccess: false as const,
  error: { code, httpStatus: 500, i18nKey, message: "failed" },
});

describe("loading", () => {
  test("the loading state stands until the values arrive", async () => {
    const pending = Promise.withResolvers<QueryResult>();
    mountConfig(settings, { answers: { "config:query:values": () => pending.promise } });
    screen.getByTestId("kumiko-screen-loading");
    pending.resolve({ isSuccess: true, data: {} });
    await openForm();
    expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull();
  });

  test("stored values prefill text and number, switching the screen loads its own", async () => {
    const other = configScreen({ tagline: { type: "text" } }, { id: "other" });
    const { update } = await showConfig(settings, {
      stored: { ...acme, tagline: "Hello" },
      feature: { featureName: "demo", screens: [other] },
    });
    expect(shownIn("siteName")).toBe("Acme");
    expect(shownIn("maxUploadMb")).toBe("25");
    update({ qn: "demo:screen:other" });
    await screen.findByTestId("field-tagline");
    expect(shownIn("tagline")).toBe("Hello");
  });

  test("reopening with retained answers shows the value changed elsewhere meanwhile", async () => {
    let siteName = "Acme";
    const dispatcher = createMockDispatcher({
      query: () => ({ isSuccess: true, data: byKey({ siteName }, (value) => ({ value })) }),
    });
    const schema = { featureName: "demo", entities: {}, screens: [settings] };
    const tree = (open: boolean) => (
      <DispatcherProvider dispatcher={dispatcher} retainedAnswers={5}>
        {open ? <KumikoScreen schema={schema} qn="demo:screen:settings" /> : null}
      </DispatcherProvider>
    );
    const { rerender } = render(tree(true));
    await waitFor(() => expect(shownIn("siteName")).toBe("Acme"));
    rerender(tree(false));
    await act(async () => {});
    siteName = "Beta";
    rerender(tree(true));
    await waitFor(() => expect(shownIn("siteName")).toBe("Beta"));
  });

  test("a failed load shows the error, retry asks again", async () => {
    let calls = 0;
    const values = () => (++calls === 1 ? failure("BOOM", "errors.boom") : {});
    mountConfig(settings, { answers: { "config:query:values": values } });
    await screen.findByTestId("kumiko-screen-error");
    await click(screen.getByTestId("kumiko-screen-retry"));
    await openForm();
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
  });

  test("fieldDescriptions stand as help text at their field only", async () => {
    await showConfig({ ...settings, fieldDescriptions: { siteName: "Shown in the tab." } });
    const description = screen.getByTestId("field-siteName-description");
    expect(description.textContent).toBe("Shown in the tab.");
    expect(screen.queryByTestId("field-maxUploadMb-description")).toBeNull();
  });
});

describe("saving", () => {
  test("the footer counts changed fields, they carry a marker, Discard restores them", async () => {
    const { saves } = await showConfig(settings, { stored: acme });
    const status = () => document.querySelector("[data-testid$='-unsaved']")?.textContent;
    const marked = () =>
      ["siteName", "maxUploadMb"].filter((f) => screen.queryByTestId(`field-${f}-changed`));
    expect(status()).toContain("No unsaved changes");
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();
    expect(marked()).toEqual([]);
    typeInto("siteName", "Other");
    expect(marked()).toEqual(["siteName"]);
    typeInto("maxUploadMb", "30");
    expect(status()).toContain("2 unsaved changes");
    expect(saveButton().textContent).toBe("Save changes");
    await click(screen.getByTestId("render-edit-discard"));
    expect(shownIn("siteName")).toBe("Acme");
    expect(shownIn("maxUploadMb")).toBe("25");
    expect(status()).toContain("No unsaved changes");
    expect(saves).toEqual([]);
  });

  test("sends one batch with the changed field only, reports Saved, locks and reloads", async () => {
    const notices: ActionNotice[] = [];
    const { saves, asked } = await showConfig(settings, {
      stored: acme,
      frame: (view) => (
        <ActionNoticeProvider notify={(notice) => notices.push(notice)}>
          {view}
        </ActionNoticeProvider>
      ),
    });
    const queries = ["config:query:values", "config:query:cascade"];
    const before = queries.map(asked);
    await saveWith("siteName", "Globex");
    await waitFor(() => expect(notices).toEqual([{ tone: "success", text: "Saved" }]));
    expect(saves).toEqual([[setCommand("siteName", "Globex")]]);
    await waitFor(() => expect(saveButton().disabled).toBe(true));
    await waitFor(() => {
      for (const [index, query] of queries.entries()) {
        expect(asked(query)).toBeGreaterThan(before[index] ?? 0);
      }
    });
  });

  test("a failed reload after the save keeps form and input beside error and retry", async () => {
    let calls = 0;
    const values = () =>
      ++calls === 1
        ? byKey(acme, (value) => ({ value, scope: "tenant" }))
        : failure("network_error", "kumiko.errors.network");
    await showConfig(settings, { answers: { "config:query:values": values } });
    await saveWith("siteName", "Other");
    await screen.findByTestId("kumiko-screen-error");
    screen.getByTestId("render-edit-form");
    screen.getByTestId("kumiko-screen-retry");
    typeInto("maxUploadMb", "30");
    expect(shownIn("maxUploadMb")).toBe("30");
    expect(shownIn("siteName")).toBe("Other");
  });

  describe("refused by the server", () => {
    const saveBoth = async (batchResult: ConfigSetup["batchResult"]) => {
      const two = configScreen({ first: { type: "text" }, second: { type: "text" } });
      await showConfig(two, { stored: { first: "a", second: "b" }, batchResult });
      typeInto("first", "changed");
      await saveWith("second", "changed");
    };
    const textOf = (field: string) => screen.getByTestId(`field-${field}`).textContent;

    test("a field error stands at the field of the failed command, not in the banner", async () => {
      const i18nKey = "errors.validation.invalid_format";
      const field = { path: "value", code: "invalid_format", i18nKey, params: { pattern: "^a$" } };
      const { error } = failure("validation_error", "errors.validation.failed");
      await saveBoth({
        isSuccess: false,
        failedIndex: 1,
        results: [],
        error: { ...error, details: { fields: [field] } },
      });
      await waitFor(() => expect(textOf("second")).toContain("Invalid format."));
      expect(textOf("first")).not.toContain("Invalid format.");
      expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    });

    test("a network failure without a failed command shows the banner", async () => {
      const failed = failure("network_error", "errors.network");
      await saveBoth({ ...failed, failedIndex: -1, results: [] });
      await screen.findByTestId("render-edit-form-error");
      expect(textOf("second")).not.toContain("Invalid format.");
    });
  });
});

// The server side of a config key is always a bare scalar, also for a money field.
describe("numbers and money", () => {
  const limits = configScreen({
    siteName: { type: "text" },
    limit: { type: "number" },
    retries: { type: "number", default: 3 },
    price: { type: "money" },
  });

  test("a number without stored value is empty or shows its default, a stored 0 is 0", async () => {
    const { unmount } = await showConfig(limits);
    expect(shownIn("limit")).toBe("");
    expect(shownIn("retries")).toBe("3");
    unmount();
    await showConfig(limits, { stored: { limit: 0 } });
    expect(shownIn("limit")).toBe("0");
  });

  test.each([
    [
      "another field leaves the empty number out",
      {},
      "siteName",
      "Globex",
      setCommand("siteName", "Globex"),
    ],
    ["a typed 0 is a set", {}, "limit", "0", setCommand("limit", 0)],
    ["a cleared number is a reset", { limit: 25 }, "limit", "", resetCommand("limit")],
    ["money is a bare number", { price: 1299 }, "price", "15.00", setCommand("price", 1500)],
    ["cleared money is a reset", { price: 1299 }, "price", "", resetCommand("price")],
  ])("saving %s", async (_name, stored, field, typed, command) => {
    const { saves } = await showConfig(limits, { stored });
    await userEvent.setup().clear(inputOf(field));
    if (typed !== "") await userEvent.setup().type(inputOf(field), typed);
    await save();
    await waitFor(() => expect(saves).toEqual([[command]]));
  });
});

describe("validation while typing", () => {
  const bank = configScreen({
    iban: { type: "text", format: "iban" },
    bic: { type: "text", format: "bic" },
  });
  const badIban = "DE89 3704 0044 0532 0130 01";
  const goodIban = "DE89 3704 0044 0532 0130 00";
  /** Real typing: the message depends on where the focus is. */
  const retype = async (field: string, value: string) => {
    await userEvent.setup().clear(inputOf(field));
    await userEvent.setup().type(inputOf(field), value);
  };
  const leaveField = () => userEvent.setup().tab();

  test("bounds: Save locks at once, the message waits for the blur, then follows", async () => {
    const { saves } = await showConfig(settings, { stored: acme });
    await retype("maxUploadMb", "5000");
    expect(saveButton().disabled).toBe(true);
    expect(errorsOf("maxUploadMb")).toBeUndefined();
    await leaveField();
    expect(errorsOf("maxUploadMb")).toBe("Must be 1000 or less.");
    await retype("maxUploadMb", "0");
    expect(errorsOf("maxUploadMb")).toBe("Must be at least 1.");
    await save();
    expect(saves).toEqual([]);
    await retype("maxUploadMb", "20");
    expect(saveButton().disabled).toBe(false);
  });

  test("a format: same, and a corrected value clears the message", async () => {
    const { saves } = await showConfig(bank);
    await retype("iban", badIban);
    expect(errorsOf("iban")).toBeUndefined();
    await leaveField();
    expect(errorsOf("iban")).toContain("Invalid IBAN");
    expect(saveButton().disabled).toBe(true);
    await save();
    expect(saves).toEqual([]);
    await retype("iban", goodIban);
    expect(errorsOf("iban")).toBeUndefined();
  });

  test("tabbing onto the info icon of the same field already counts as leaving it", async () => {
    const levels = [{ ...level("default", "", true) }];
    const cascade = { value: "", source: "default", levels };
    await showConfig(bank, { answers: { "config:query:cascade": byKey({ iban: cascade }) } });
    const origin = await screen.findByTestId("config-cascade-origin");
    await retype("iban", badIban);
    await leaveField();
    expect(document.activeElement).toBe(origin);
    expect(errorsOf("iban")).toContain("Invalid IBAN");
  });

  test("a locked Save counts every invalid changed field, also one not left yet", async () => {
    await showConfig(bank);
    const toCheck = () => screen.queryByTestId("render-edit-fields-to-check")?.textContent;
    expect(toCheck()).toBeUndefined();
    await retype("iban", badIban);
    expect(toCheck()).toBe("1 field to check");
    await retype("bic", "GENODEF1S0");
    expect(errorsOf("bic")).toBeUndefined();
    expect(toCheck()).toBe("2 fields to check");
    expect(saveButton().disabled).toBe(true);
    await retype("bic", "GENODEF1S04");
    expect(toCheck()).toBe("1 field to check");
  });

  test("a stored invalid value stays saveable while only another field changes", async () => {
    const legacy = configScreen({
      siteName: { type: "text" },
      website: { type: "text", format: "website" },
    });
    const { saves } = await showConfig(legacy, {
      stored: { siteName: "Acme", website: "see business card" },
    });
    await saveWith("siteName", "Acme Ltd");
    await waitFor(() => expect(saves).toEqual([[setCommand("siteName", "Acme Ltd")]]));
    await userEvent.setup().type(inputOf("website"), "!");
    await leaveField();
    expect(errorsOf("website")).toContain("Invalid web address");
  });
});
