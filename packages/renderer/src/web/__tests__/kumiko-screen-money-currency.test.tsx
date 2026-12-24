// A money field names the source of its currency: `{ kind: "literal" }` resolves at once,
// `{ kind: "tenant" }` reads the config key `tenant-settings:config:currency` first.

import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityDefinition,
  SecretMintScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import {
  actionForm,
  failure,
  mountTasks,
  openTasks,
  press,
  taskEdit,
} from "./_kumiko-screen-helpers.tsx";
import { type Answer, inputOf, screen, waitFor } from "./test-utils.tsx";

const configQuery = "config:query:values";
const currencyKey = "tenant-settings:config:currency";
const tenantCurrency = (value: string) => ({
  answers: { [configQuery]: { [currencyKey]: { value, scope: "tenant", source: "tenant-row" } } },
});
const literal = (code: string) => ({ kind: "literal", code });
const money = (amount: number, currency: string) => ({ amount, currency });

/** Types key by key: the money input formats while typing. */
async function fill(values: Record<string, string>) {
  const user = userEvent.setup();
  for (const [field, value] of Object.entries(values)) {
    await user.clear(inputOf(field));
    await user.type(inputOf(field), value);
  }
  await press("render-edit-submit");
}

// An actionForm has no entity and therefore no `defaultCurrency`: an untouched money field used
// to submit a bare `0`, which the zod schema of the handler rejects.
describe("actionForm: currency of a money field", () => {
  const payForm = (currency: object) =>
    actionForm("pay", {
      amount: { type: "money", required: true, currency },
      note: { type: "text" },
    } as unknown as ActionFormScreenDefinition["fields"]);

  test("a literal currency is submitted and never asks the config", async () => {
    const { writes, queries } = await openTasks(payForm(literal("CHF")), tenantCurrency("GBP"));
    await fill({ amount: "12.50", note: "paid" });

    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]?.type).toBe("tasks:write:task:pay");
    expect(writes[0]?.payload).toHaveProperty("amount", money(1250, "CHF"));
    expect(queries).toEqual([]);
  });

  test("a tenant currency holds the form back until the config is there", async () => {
    const { writes, queries } = mountTasks(payForm({ kind: "tenant" }), tenantCurrency("GBP"));
    // An EUR default would otherwise be visible and, on a fast click, submittable.
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
    await screen.findByTestId("render-edit-form");
    // Only the one key, not every readable config key.
    expect(queries).toEqual([{ type: configQuery, payload: { keys: [currencyKey] } }]);

    await fill({ amount: "7", note: "paid" });
    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]?.payload).toHaveProperty("amount", money(700, "GBP"));
  });

  test.each([
    ["failing", { answers: { [configQuery]: failure() } }],
    ["empty", tenantCurrency("")],
  ])("a %s config lookup blocks the form instead of guessing a currency", async (_name, config) => {
    mountTasks(payForm({ kind: "tenant" }), config);
    const blocked = await screen.findByTestId("kumiko-screen-currency-unresolved");
    expect(blocked).not.toBeNull();
    expect(screen.queryByTestId("render-edit-form")).toBeNull();
  });
});

test("secretMint: mint step and confirm step both submit their literal currency", async () => {
  const {
    id: _id,
    type: _type,
    ...mint
  } = actionForm("mint", {
    amount: { type: "money", required: true, currency: literal("CHF") },
    note: { type: "text" },
  } as unknown as ActionFormScreenDefinition["fields"]);
  const mintScreen = {
    ...mint,
    id: "mint",
    type: "secretMint",
    reveal: { fields: [{ field: "token", label: "Token" }] },
    confirm: {
      handler: "tasks:write:task:confirm",
      fields: {
        fee: { type: "money", required: true, currency: literal("GBP") },
        code: { type: "text" },
      },
      layout: { sections: [{ fields: ["fee", "code"] }] },
    },
  } as unknown as SecretMintScreenDefinition;
  const { writes } = await openTasks(mintScreen, {
    write: () => ({ isSuccess: true, data: { token: "kpat_secret" } }),
  });

  await fill({ amount: "3", note: "mint it" });
  await screen.findByTestId("kumiko-screen-secret-mint-reveal");
  expect(writes).toHaveLength(1);
  expect(writes[0]?.type).toBe("tasks:write:task:mint");
  expect(writes[0]?.payload).toHaveProperty("amount", money(300, "CHF"));

  await fill({ fee: "4.25", code: "123456" });
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1]?.type).toBe("tasks:write:task:confirm");
  expect(writes[1]?.payload).toHaveProperty("fee", money(425, "GBP"));
});

describe("entityEdit: currency of a money field", () => {
  // Only `price` opts into the tenant currency, the others keep entity.defaultCurrency.
  const invoice = {
    defaultCurrency: "EUR",
    fields: {
      price: { type: "money", currency: { kind: "tenant" } },
      cost: { type: "money" },
      fee: { type: "money" },
    },
  } as unknown as EntityDefinition;
  const invoiceEdit = (...fields: string[]) => taskEdit({ layout: { sections: [{ fields }] } });
  const wholeInvoice = invoiceEdit("price", "cost", "fee");

  test("update: tenant currency for the empty declared field, others keep theirs", async () => {
    const stored = { id: "inv-1", version: 4, price: null, cost: money(5000, "CHF"), fee: null };
    const { writes } = await openTasks(wholeInvoice, {
      entity: invoice,
      entityId: "inv-1",
      data: stored,
      ...tenantCurrency("GBP"),
    });
    await fill({ price: "10.00", cost: "75.00", fee: "5.00" });

    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]).toEqual({
      type: "tasks:write:task:update",
      payload: {
        id: "inv-1",
        version: 4,
        changes: { price: money(1000, "GBP"), cost: money(7500, "CHF"), fee: money(500, "EUR") },
      },
    });
  });

  test("create: declared field submits the tenant currency, untouched money omitted", async () => {
    const { writes } = await openTasks(wholeInvoice, { entity: invoice, ...tenantCurrency("GBP") });
    await fill({ price: "10.00", cost: "20.00" });

    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]).toEqual({
      type: "tasks:write:task:create",
      payload: { price: money(1000, "GBP"), cost: money(2000, "EUR") },
    });
  });

  // Every degradation must release the form (not hang on the loading banner) and fall back to
  // entity.defaultCurrency instead of a silently wrong code.
  test.each<[string, Answer]>([
    ["config query fails", failure()],
    ["config key absent (tenant-settings not installed)", {}],
    ["config key empty", tenantCurrency("").answers[configQuery] ?? {}],
  ])("create: %s → declared field falls back to EUR", async (_name, config) => {
    const answers = { [configQuery]: config };
    const { writes } = await openTasks(wholeInvoice, { entity: invoice, answers });
    await fill({ price: "7.00" });

    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]?.payload).toHaveProperty("price", money(700, "EUR"));
  });

  test("without a tenant-declared field the config is never asked", async () => {
    const plain = {
      defaultCurrency: "EUR",
      fields: { cost: { type: "money" } },
    } as unknown as EntityDefinition;
    const { queries } = await openTasks(invoiceEdit("cost"), { entity: plain });
    await screen.findByTestId("render-edit-form");
    expect(queries).toEqual([]);
  });
});
