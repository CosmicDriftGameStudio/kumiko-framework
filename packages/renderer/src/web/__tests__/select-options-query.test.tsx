// A select field with `optionsQuery` loads its options from a query handler
// instead of a static list. On a configEdit screen the stored value must stay
// visible when it is not (yet) in the result, and a pick must be written as-is:
// no client-side check against the (empty) static options.

import { describe, expect, mock, test } from "bun:test";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { type MockBatchHandler, mountScreen, screen, waitFor } from "./test-utils.tsx";

const OPTIONS_QUERY = "catalog:query:model-options";
const OPTIONS_PAYLOAD = { modality: "text", provider: "anthropic" } as const;

const MODEL_A = { value: "model-a", label: "Model A (fast)" };
const MODEL_B = { value: "model-b", label: "Model B (smart)" };

/** configEdit screen over one section; every field is backed by `demo:config:<name>`. */
function configScreen(id: string, fields: Record<string, unknown>): ConfigEditScreenDefinition {
  const names = Object.keys(fields);
  return {
    id,
    type: "configEdit",
    scope: "tenant",
    configKeys: Object.fromEntries(names.map((name) => [name, `demo:config:${name}`])),
    // @cast-boundary inline schema-author shape — FieldDefinition union too narrow
    fields: fields as ConfigEditScreenDefinition["fields"],
    layout: { sections: [{ title: "Model", fields: names }] },
  };
}

const ok = (data: unknown) => ({ isSuccess: true as const, data });

const stored = (values: Record<string, string>) =>
  ok(
    Object.fromEntries(
      Object.entries(values).map(([name, value]) => [
        `demo:config:${name}`,
        { value, scope: "tenant" },
      ]),
    ),
  );

const batchRecorder = () =>
  mock<MockBatchHandler>(async () => ({ isSuccess: true as const, results: [] }));

const mountForm = async (...[definition, options]: Parameters<typeof mountScreen>) => {
  mountScreen(definition, { appFeatures: [], ...options });
  await screen.findByTestId("render-edit-form");
};

const combobox = (field: string) => screen.getByTestId(`combobox-kumiko-edit-${field}`);

const shows = (field: string, text: string) =>
  waitFor(() => expect(combobox(field).textContent).toContain(text));

const modelScreen = configScreen("model-settings", {
  model: {
    type: "select",
    options: [],
    optionsQuery: OPTIONS_QUERY,
    optionsQueryPayload: OPTIONS_PAYLOAD,
  },
});

describe("select optionsQuery on a configEdit screen", () => {
  async function mountModel(model: string) {
    const optionCalls: unknown[] = [];
    const batchSpy = batchRecorder();
    await mountForm(modelScreen, {
      server: {
        query: async (qn: string, payload: unknown) => {
          if (qn !== OPTIONS_QUERY) return stored({ model });
          optionCalls.push(payload);
          return ok({ rows: [MODEL_A, MODEL_B] });
        },
        batch: batchSpy,
      },
    });
    return { optionCalls, batchSpy, user: userEvent.setup() };
  }

  test("queries with the static payload and shows the returned labels verbatim", async () => {
    const { optionCalls, user } = await mountModel("model-a");
    expect(optionCalls[0]).toEqual(OPTIONS_PAYLOAD);

    await shows("model", "Model A (fast)");
    await user.click(combobox("model"));
    await screen.findByText("Model B (smart)");
  });

  test("a stored value missing from the result stays visible as its raw value", async () => {
    await mountModel("retired-model");
    await shows("model", "retired-model");
  });

  test("picking an option and saving writes exactly that value", async () => {
    const { batchSpy, user } = await mountModel("model-a");
    await shows("model", "Model A (fast)");
    await user.click(combobox("model"));
    await user.click(await screen.findByText("Model B (smart)"));
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(batchSpy).toHaveBeenCalled());
    const commands = batchSpy.mock.calls[0]?.[0];
    if (!commands) throw new Error("batchSpy not called");
    expect(commands).toEqual([
      {
        type: "config:write:set",
        payload: { key: "demo:config:model", value: "model-b", scope: "tenant" },
      },
    ]);
  });
});

describe("select optionsQuery depending on a sibling field", () => {
  const dependentScreen = configScreen("dependent-settings", {
    provider: { type: "select", options: ["anthropic", "openai"], display: "dropdown" },
    model: {
      type: "select",
      options: [],
      optionsQuery: OPTIONS_QUERY,
      optionsQueryPayload: { provider: { field: "provider" }, modality: "text" },
    },
  });

  async function mountDependent(provider: string, model: string) {
    const optionCalls: Record<string, unknown>[] = [];
    const batchSpy = batchRecorder();
    await mountForm(dependentScreen, {
      server: {
        query: async (qn: string, payload: unknown) => {
          if (qn !== OPTIONS_QUERY) return stored({ provider, model });
          const asked = payload as Record<string, unknown>;
          optionCalls.push(asked);
          const openai = [{ value: "model-x", label: "Model X" }, MODEL_A];
          return ok({ rows: asked["provider"] === "openai" ? openai : [MODEL_A, MODEL_B] });
        },
        batch: batchSpy,
      },
    });
    await waitFor(() => expect(optionCalls.length).toBeGreaterThan(0));
    return { optionCalls, batchSpy, user: userEvent.setup() };
  }

  async function switchProviderTo(user: ReturnType<typeof userEvent.setup>, label: string) {
    await user.click(combobox("provider"));
    await user.click(await screen.findByText(label));
  }

  test.each([
    {
      name: "the payload carries the sibling field's current value next to literals",
      provider: "anthropic",
      model: "model-a",
      payload: { provider: "anthropic", modality: "text" },
    },
    {
      name: "an empty sibling value leaves its key out of the payload",
      provider: "",
      model: "",
      payload: { modality: "text" },
    },
  ])("$name", async ({ provider, model, payload }) => {
    const { optionCalls } = await mountDependent(provider, model);
    expect(optionCalls[0]).toEqual(payload);
  });

  test("a first load with the stored value missing keeps the value", async () => {
    await mountDependent("anthropic", "retired-model");
    await shows("model", "retired-model");
  });

  test("changing the sibling reloads; a value missing from the new rows is cleared", async () => {
    const { user, optionCalls, batchSpy } = await mountDependent("anthropic", "model-b");
    await shows("model", "Model B (smart)");
    await switchProviderTo(user, "openai");
    await waitFor(() =>
      expect(optionCalls.at(-1)).toEqual({ provider: "openai", modality: "text" }),
    );
    await waitFor(() => expect(combobox("model").textContent).not.toContain("model-b"));
    expect(combobox("model").textContent).not.toContain("Model B (smart)");
    await user.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(batchSpy).toHaveBeenCalled());
    // "" must not be stored as an override: it resets the key to the inherited value.
    expect(batchSpy.mock.calls[0]?.[0]).toContainEqual({
      type: "config:write:reset",
      payload: { key: "demo:config:model", scope: "tenant" },
    });
    expect(batchSpy.mock.calls[0]?.[0]).not.toContainEqual(
      expect.objectContaining({
        type: "config:write:set",
        payload: expect.objectContaining({ key: "demo:config:model" }),
      }),
    );
  });

  test("changing the sibling keeps a value that the new rows still contain", async () => {
    const { user, optionCalls } = await mountDependent("anthropic", "model-a");
    await shows("model", "Model A (fast)");
    await switchProviderTo(user, "openai");
    await waitFor(() => expect(optionCalls.at(-1)?.["provider"]).toBe("openai"));
    await waitFor(() => expect(combobox("model").hasAttribute("disabled")).toBe(false));
    expect(combobox("model").textContent).toContain("Model A (fast)");
  });
});

type Level = readonly [source: string, value: string | undefined, isActive?: boolean];

const cascadeOf = (key: string, value: string, levels: readonly Level[]) =>
  ok({
    [key]: {
      value,
      source: "tenant-row",
      levels: levels.map(([source, level, isActive = false]) => ({
        source,
        label: source,
        value: level,
        isActive,
        hasValue: level !== undefined,
      })),
    },
  });

const findCascade = () => screen.findByTestId("config-cascade");

describe("config origin line for a static-options select", () => {
  test("shows the default's option label instead of the raw value", async () => {
    const levels: Level[] = [
      ["tenant-row", "fast-mode", true],
      ["default", "slow-mode"],
    ];
    await mountForm(
      configScreen("static-settings", {
        mode: { type: "select", options: ["fast-mode", "slow-mode"] },
      }),
      {
        server: {
          query: async (qn: string) =>
            qn === "config:query:cascade"
              ? cascadeOf("demo:config:mode", "fast-mode", levels)
              : stored({ mode: "fast-mode" }),
        },
        translate: (key: string) =>
          key.endsWith(":field:mode:option:slow-mode") ? "Slow mode" : key,
      },
    );

    const cascade = await findCascade();
    await waitFor(() => expect(cascade.textContent).toContain("Slow mode"));
    expect(cascade.textContent).not.toContain("slow-mode");
  });
});

describe("config origin line for an optionsQuery select", () => {
  test("origin line and level rows show option labels instead of stored ids", async () => {
    const user = userEvent.setup();
    const rows = [
      { value: "0b1c-uuid", label: "Model A (fast)" },
      { value: "7e2d-uuid", label: "Model B (cheap)" },
    ];
    const levels: Level[] = [
      ["tenant-row", "0b1c-uuid", true],
      ["computed", undefined],
      ["default", "7e2d-uuid"],
    ];
    await mountForm(modelScreen, {
      server: {
        query: async (qn: string) => {
          if (qn === OPTIONS_QUERY) return ok({ rows });
          if (qn === "config:query:cascade") {
            return cascadeOf("demo:config:model", "0b1c-uuid", levels);
          }
          return stored({ model: "0b1c-uuid" });
        },
      },
    });

    const cascade = await findCascade();
    await waitFor(() => expect(cascade.textContent).toContain("Model B (cheap)"));
    expect(cascade.textContent).not.toContain("7e2d-uuid");

    await user.click(screen.getByRole("button", { name: "Show all levels" }));
    await waitFor(() => expect(cascade.textContent).toContain("Model A (fast)"));
    expect(cascade.textContent).not.toContain("0b1c-uuid");
  });
});

describe("optionsQuery rows with disabled, hint and aside", () => {
  type PlanField = {
    readonly options: readonly string[];
    readonly optionsQuery?: string;
    readonly radioVariant?: "list" | "card";
  };

  const CARD_QUERY_FIELD: PlanField = {
    options: [],
    optionsQuery: OPTIONS_QUERY,
    radioVariant: "card",
  };

  const mountPlans = (
    current: string,
    rows: readonly Record<string, unknown>[],
    plan: PlanField = CARD_QUERY_FIELD,
  ) =>
    mountForm(
      configScreen("plan-settings", { plan: { type: "select", display: "radio", ...plan } }),
      {
        server: {
          query: async (qn: string) =>
            qn === OPTIONS_QUERY ? ok({ rows }) : stored({ plan: current }),
        },
      },
    );

  const planRadio = async (value: string) =>
    (await screen.findByTestId(`radio-list-kumiko-edit-plan-${value}`)) as HTMLInputElement;

  const ROWS = [
    { value: "free", label: "Free", aside: "0 €/Monat" },
    { value: "pro", label: "Pro", aside: "Preis offen", disabled: true, hint: "Nur ab Starter" },
  ];

  test("disabled row is not choosable; hint below the label, aside in the card", async () => {
    await mountPlans("free", ROWS);
    expect((await planRadio("pro")).disabled).toBe(true);
    screen.getByText("Nur ab Starter");
    screen.getByText("Preis offen");
    expect((await planRadio("free")).disabled).toBe(false);
  });

  test("the stored value stays enabled even when its row is disabled", async () => {
    await mountPlans("pro", ROWS);
    const pro = await planRadio("pro");
    expect(pro.disabled).toBe(false);
    expect(pro.checked).toBe(true);
  });

  test.each([
    {
      source: "query rows without an aside",
      rows: [
        { value: "free", label: "Free" },
        { value: "pro", label: "Pro" },
      ],
      plan: CARD_QUERY_FIELD,
      label: "Free",
    },
    {
      source: "static options",
      rows: [],
      plan: { options: ["free", "pro"], radioVariant: "card" } satisfies PlanField,
      label: "free",
    },
  ])("radioVariant card renders cards for $source", async ({ rows, plan, label }) => {
    await mountPlans("free", rows, plan);
    await planRadio("pro");
    expect(screen.getByText(label).className).toContain("font-semibold");
  });

  test("an aside without radioVariant stays a plain list and shows no aside", async () => {
    await mountPlans("free", ROWS, { options: [], optionsQuery: OPTIONS_QUERY });
    await planRadio("pro");
    expect(screen.getByText("Free").className).not.toContain("font-semibold");
    expect(screen.queryByText("Preis offen")).toBeNull();
  });
});
