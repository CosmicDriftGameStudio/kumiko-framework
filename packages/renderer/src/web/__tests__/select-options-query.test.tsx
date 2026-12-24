// A select field with `optionsQuery` loads its options from a query handler instead of a static
// list. A row with `default: true` is pre-selected in an actionForm while the field is empty.

import { describe, expect, test } from "bun:test";
import type { SelectFieldDef } from "@cosmicdrift/kumiko-types/fields";
import { hasUnsavedInput } from "../../leave-guard.ts";
import { showForm, submit } from "./_action-form-stage.tsx";
import {
  byKey,
  configScreen,
  level,
  resetCommand,
  save,
  saveWith,
  setCommand,
  showConfig,
} from "./_config-edit-stage.tsx";
import { pick, picker, pickerEnabled, pickerShows } from "./_picker-stage.tsx";
import { type Answer, click, screen, typeInto, waitFor } from "./test-utils.tsx";

const OPTIONS_QUERY = "catalog:query:model-options";

const queriedSelect = (extra: Partial<SelectFieldDef> = {}): SelectFieldDef => ({
  type: "select",
  options: [],
  optionsQuery: OPTIONS_QUERY,
  ...extra,
});

type Queries = readonly { readonly type: string; readonly payload: unknown }[];
const askedOptions = (queries: Queries) =>
  queries.filter(({ type }) => type === OPTIONS_QUERY).map(({ payload }) => payload);

const MODEL_A = { value: "model-a", label: "Model A (fast)" };
const MODEL_B = { value: "model-b", label: "Model B (smart)" };

describe("select optionsQuery on a configEdit screen", () => {
  const OPTIONS_PAYLOAD = { modality: "text", provider: "anthropic" };
  const modelScreen = configScreen({
    model: queriedSelect({ optionsQueryPayload: OPTIONS_PAYLOAD }),
  });
  const showModel = (model: string) =>
    showConfig(modelScreen, {
      stored: { model },
      answers: { [OPTIONS_QUERY]: [MODEL_A, MODEL_B] },
    });

  test("queries with the static payload and shows the returned labels verbatim", async () => {
    const { queries } = await showModel("model-a");
    expect(askedOptions(queries)[0]).toEqual(OPTIONS_PAYLOAD);

    await pickerShows("model", "Model A (fast)");
    await click(picker("model"));
    expect((await screen.findByText("Model B (smart)")).textContent).toBe("Model B (smart)");
  });

  // No client-side check against the (empty) static options.
  test("picking an option and saving writes exactly that value", async () => {
    const { saves } = await showModel("model-a");
    await pickerShows("model", "Model A (fast)");
    await pick("model", "Model B (smart)");
    await save();
    expect(saves).toEqual([[setCommand("model", "model-b")]]);
  });

  test("a stored value missing from the result stays visible as its raw value", async () => {
    await showModel("retired-model");
    await pickerEnabled("model");
    expect(picker("model").textContent).toContain("retired-model");
  });

  // A never-set key stays inherited, saving another field must not write the suggestion.
  test("a default row is not pre-selected and not written with another field", async () => {
    const { saves } = await showConfig(
      configScreen({ model: queriedSelect(), label: { type: "text" } }),
      {
        stored: { label: "old" },
        answers: { [OPTIONS_QUERY]: [MODEL_A, { ...MODEL_B, default: true }] },
      },
    );
    await pickerEnabled("model");
    expect(picker("model").textContent).not.toContain("Model B");
    await saveWith("label", "new");
    expect(saves).toEqual([[setCommand("label", "new")]]);
  });
});

describe("select optionsQuery depending on a sibling field", () => {
  const dependentScreen = configScreen({
    provider: { type: "select", options: ["anthropic", "openai"], display: "dropdown" },
    model: queriedSelect({
      optionsQueryPayload: { provider: { field: "provider" }, modality: "text" },
    }),
  });
  const modelsOf: Answer = ({ provider }) =>
    provider === "openai" ? [{ value: "model-x", label: "Model X" }, MODEL_A] : [MODEL_A, MODEL_B];

  async function showDependent(provider: string, model: string) {
    const view = await showConfig(dependentScreen, {
      stored: { provider, model },
      answers: { [OPTIONS_QUERY]: modelsOf },
    });
    await waitFor(() => expect(view.asked(OPTIONS_QUERY)).toBeGreaterThan(0));
    return view;
  }

  test.each([
    [
      "the payload carries the sibling's current value next to literals",
      { provider: "anthropic", model: "model-a" },
      { provider: "anthropic", modality: "text" },
    ],
    [
      "an empty sibling value leaves its key out of the payload",
      { provider: "", model: "" },
      { modality: "text" },
    ],
  ])("%s", async (_name, { provider, model }, payload) => {
    const { queries } = await showDependent(provider, model);
    expect(askedOptions(queries)[0]).toEqual(payload);
  });

  test("a first load with the stored value missing keeps the value", async () => {
    await showDependent("anthropic", "retired-model");
    await pickerEnabled("model");
    expect(picker("model").textContent).toContain("retired-model");
  });

  test("changing the sibling reloads; a value missing from the new rows is cleared", async () => {
    const { queries, saves } = await showDependent("anthropic", "model-b");
    await pickerShows("model", "Model B (smart)");
    await pick("provider", "openai");
    await waitFor(() =>
      expect(askedOptions(queries).at(-1)).toEqual({ provider: "openai", modality: "text" }),
    );
    await waitFor(() => expect(picker("model").textContent).not.toContain("model-b"));
    expect(picker("model").textContent).not.toContain("Model B (smart)");
    await save();
    // "" must not be stored as an override: it resets the key to the inherited value.
    expect(saves).toEqual([[setCommand("provider", "openai"), resetCommand("model")]]);
  });

  test("changing the sibling keeps a value that the new rows still contain", async () => {
    const { queries } = await showDependent("anthropic", "model-a");
    await pickerShows("model", "Model A (fast)");
    await pick("provider", "openai");
    await waitFor(() => expect(askedOptions(queries).at(-1)).toMatchObject({ provider: "openai" }));
    await pickerEnabled("model");
    expect(picker("model").textContent).toContain("Model A (fast)");
  });
});

describe("config origin line of a select", () => {
  test("static options: the default's option label instead of the raw value", async () => {
    await showConfig(
      configScreen({ mode: { type: "select", options: ["fast-mode", "slow-mode"] } }),
      {
        overridden: { mode: ["fast-mode", "slow-mode"] },
        translate: (key) => (key.endsWith(":field:mode:option:slow-mode") ? "Slow mode" : key),
      },
    );
    const cascade = await screen.findByTestId("config-cascade");
    await waitFor(() => expect(cascade.textContent).toContain("Slow mode"));
    expect(cascade.textContent).not.toContain("slow-mode");
  });

  test("optionsQuery: origin line and level rows show option labels, not stored ids", async () => {
    const levels = [
      level("tenant-row", "0b1c-uuid", true),
      { ...level("computed", undefined), hasValue: false },
      level("default", "7e2d-uuid"),
    ];
    await showConfig(configScreen({ model: queriedSelect() }), {
      stored: { model: "0b1c-uuid" },
      answers: {
        [OPTIONS_QUERY]: [
          { value: "0b1c-uuid", label: "Model A (fast)" },
          { value: "7e2d-uuid", label: "Model B (cheap)" },
        ],
        "config:query:cascade": byKey({
          model: { value: "0b1c-uuid", source: "tenant-row", levels },
        }),
      },
    });
    const cascade = await screen.findByTestId("config-cascade");
    await waitFor(() => expect(cascade.textContent).toContain("Model B (cheap)"));
    expect(cascade.textContent).not.toContain("7e2d-uuid");

    await click(screen.getByRole("button", { name: "Show all levels" }));
    await waitFor(() => expect(cascade.textContent).toContain("Model A (fast)"));
    expect(cascade.textContent).not.toContain("0b1c-uuid");
  });
});

describe("optionsQuery rows with disabled, hint and aside", () => {
  const ROWS = [
    { value: "free", label: "Free", aside: "0 €/Monat" },
    { value: "pro", label: "Pro", aside: "Preis offen", disabled: true, hint: "Nur ab Starter" },
  ];
  const cards = queriedSelect({ radioVariant: "card" });

  async function showPlans(stored: string, rows: Answer = ROWS, plan: SelectFieldDef = cards) {
    await showConfig(configScreen({ plan: { display: "radio", ...plan } }), {
      stored: { plan: stored },
      answers: { [OPTIONS_QUERY]: rows },
    });
    const radio = (value: string) =>
      screen.findByTestId<HTMLInputElement>(`radio-list-kumiko-edit-plan-${value}`);
    return { free: await radio("free"), pro: await radio("pro") };
  }
  const isBold = (label: string) => screen.getByText(label).className.includes("font-semibold");

  test("disabled row is not choosable; hint below the label, aside in the card", async () => {
    const { free, pro } = await showPlans("free");
    expect([free.disabled, pro.disabled]).toEqual([false, true]);
    expect(screen.getByText("Nur ab Starter").id).toBe(pro.getAttribute("aria-describedby") ?? "");
    expect(screen.queryByText("Preis offen")).not.toBeNull();
  });

  test("the stored value stays enabled even when its row is disabled", async () => {
    const { pro } = await showPlans("pro");
    expect([pro.disabled, pro.checked]).toEqual([false, true]);
  });

  test("radioVariant card renders cards for query rows without an aside", async () => {
    await showPlans("free", [
      { value: "free", label: "Free" },
      { value: "pro", label: "Pro" },
    ]);
    expect(isBold("Free")).toBe(true);
  });

  test("radioVariant card renders cards for static options", async () => {
    await showPlans("free", [], {
      type: "select",
      options: ["free", "pro"],
      radioVariant: "card",
    });
    expect(isBold("free")).toBe(true);
  });

  test("an aside without radioVariant stays a plain list and shows no aside", async () => {
    await showPlans("free", ROWS, queriedSelect());
    expect(isBold("Free")).toBe(false);
    expect(screen.queryByText("Preis offen")).toBeNull();
  });
});

describe("select optionsQuery default row in an actionForm", () => {
  const modelsByProvider: Record<string, readonly object[]> = {
    anthropic: [
      { value: "model-a", label: "Model A" },
      { value: "model-b", label: "Model B", default: true },
      { value: "model-c", label: "Model C", default: true },
    ],
    openai: [
      { value: "model-x", label: "Model X" },
      { value: "model-y", label: "Model Y", default: true },
    ],
    plain: [
      { value: "model-p", label: "Model P" },
      { value: "model-q", label: "Model Q" },
    ],
  };
  const showModels = (params: Record<string, string> = {}) =>
    showForm(
      {
        fields: {
          provider: { type: "select", options: Object.keys(modelsByProvider) },
          model: queriedSelect({ optionsQueryPayload: { provider: { field: "provider" } } }),
        },
        urlPrefillFields: ["provider", "model"],
        submitPrefilled: true,
      },
      {
        params,
        answers: { [OPTIONS_QUERY]: ({ provider }) => modelsByProvider[String(provider)] ?? [] },
      },
    );
  const chooseProvider = (provider: string) =>
    click(screen.getByTestId(`segmented-kumiko-edit-provider-${provider}`));
  const shownModels = () =>
    ["A", "B", "C", "P", "Q", "X", "Y"].filter((letter) =>
      picker("model").textContent?.includes(`Model ${letter}`),
    );

  test("the suggestion (not the first row) is seeded and submitted untouched", async () => {
    const { sent } = showModels({ provider: "openai" });
    await pickerShows("model", "Model Y");
    expect(hasUnsavedInput()).toBe(false);
    await submit();
    await waitFor(() => expect(sent()).toEqual([{ provider: "openai", model: "model-y" }]));
  });

  test("with several default rows the first one wins", async () => {
    showModels({ provider: "anthropic" });
    await pickerShows("model", "Model B");
    expect(shownModels()).toEqual(["B"]);
  });

  test("without a default row the field stays empty", async () => {
    showModels({ provider: "plain" });
    await pickerEnabled("model");
    expect(shownModels()).toEqual([]);
  });

  test("an already set value is not overwritten", async () => {
    const { sent } = showModels({ provider: "anthropic", model: "model-a" });
    await pickerShows("model", "Model A");
    await pickerEnabled("model");
    expect(shownModels()).toEqual(["A"]);
    await submit();
    await waitFor(() => expect(sent()).toEqual([{ provider: "anthropic", model: "model-a" }]));
  });

  test("an empty field gets the new default after a payload change, as a real change", async () => {
    const { sent } = showModels();
    await chooseProvider("openai");
    await pickerShows("model", "Model Y");
    expect(hasUnsavedInput()).toBe(true);
    await submit();
    await waitFor(() => expect(sent()).toEqual([{ provider: "openai", model: "model-y" }]));
  });

  test("an empty field stays empty after a payload change to rows without a default", async () => {
    showModels();
    await chooseProvider("plain");
    await pickerEnabled("model");
    expect(shownModels()).toEqual([]);
  });

  test("a value dropped by a payload change is replaced by the new default", async () => {
    const { sent } = showModels({ provider: "anthropic", model: "model-a" });
    await pickerShows("model", "Model A");
    await chooseProvider("openai");
    await pickerShows("model", "Model Y");
    await submit();
    await waitFor(() => expect(sent()).toEqual([{ provider: "openai", model: "model-y" }]));
  });

  test("the seeded default clears the required error raised by an early submit", async () => {
    const options = Promise.withResolvers<readonly object[]>();
    showForm(
      { fields: { note: { type: "text" }, model: queriedSelect({ required: true }) } },
      { answers: { [OPTIONS_QUERY]: () => options.promise.then((rows) => ({ rows })) } },
    );
    typeInto("note", "x");
    await submit();
    const requiredError = () => document.getElementById("kumiko-edit-model-error");
    await waitFor(() => expect(requiredError()).not.toBeNull());

    options.resolve([MODEL_A, { ...MODEL_B, default: true }]);
    await pickerShows("model", "Model B");
    expect(requiredError()).toBeNull();
  });
});
