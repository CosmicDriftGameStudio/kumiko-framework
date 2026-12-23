// A `money` field declaring `currency: { kind: "tenant" }` resolves
// its empty-value currency from the tenant-settings config key
// (`tenant-settings:config:currency`) via `config:query:values`, instead of
// entity.defaultCurrency ?? "EUR". A stored value always keeps its own
// currency, and a field without the declaration is unaffected.

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen } from "../../index.ts";
import {
  createMockDispatcher,
  type MockDispatcherOptions,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

// `price` opts into the tenant-settings currency; `cost`/`fee` don't and
// keep today's entity.defaultCurrency ("EUR") fallback.
const invoiceEntity = {
  defaultCurrency: "EUR",
  fields: {
    price: { type: "money", currency: { kind: "tenant" } },
    cost: { type: "money" },
    fee: { type: "money" },
  },
} as unknown as EntityDefinition;

function schemaFor(entity: string, definition: EntityDefinition, fields: string[]): FeatureSchema {
  const editScreen: EntityEditScreenDefinition = {
    id: `${entity}-edit`,
    type: "entityEdit",
    entity,
    layout: { sections: [{ fields }] },
  };
  return { featureName: "billing", entities: { [entity]: definition }, screens: [editScreen] };
}

const schema = schemaFor("invoice", invoiceEntity, ["price", "cost", "fee"]);

const TENANT_CURRENCY_VALUES = {
  "tenant-settings:config:currency": { value: "GBP", scope: "tenant", source: "tenant-row" },
};

const storedInvoice = {
  id: "inv-1",
  version: 4,
  price: null,
  cost: { amount: 5000, currency: "EUR" },
  fee: null,
};

const emptyList = { isSuccess: true as const, data: { rows: [], nextCursor: null } };

type Query = NonNullable<MockDispatcherOptions["query"]>;

const tenantQuery: Query = async (type: string) => {
  if (type === "billing:query:invoice:detail") return { isSuccess: true, data: storedInvoice };
  if (type === "config:query:values") return { isSuccess: true, data: TENANT_CURRENCY_VALUES };
  return emptyList;
};

/** Mounts the invoice edit screen and records every write. */
function mountInvoice({ query = tenantQuery, entityId = "" } = {}) {
  const writeCalls: { type: string; payload: unknown }[] = [];
  const dispatcher = createMockDispatcher({
    query,
    write: async (type: string, payload: unknown) => {
      writeCalls.push({ type, payload });
      return { isSuccess: true, data: { id: entityId || "inv-2" } };
    },
  });
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <KumikoScreen
        schema={schema}
        qn="billing:screen:invoice-edit"
        {...(entityId !== "" && { entityId })}
      />
    </DispatcherProvider>,
  );
  return writeCalls;
}

// Two sequential real async stages (detail, then tenant-currency): the default 1000ms
// waitFor timeout flakes under load (render-edit.test.tsx uses the same 3000ms).
const formLoaded = () =>
  waitFor(() => expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull(), {
    timeout: 3000,
  });

async function typeMoney(testId: string, amount: string): Promise<void> {
  const input = screen.getByTestId(testId).querySelector("input");
  if (!input) throw new Error(`expected an <input> inside ${testId}`);
  const user = userEvent.setup();
  await user.clear(input);
  await user.type(input, amount);
}

const submit = () => userEvent.setup().click(screen.getByTestId("render-edit-submit"));

const eur = (amount: number) => ({ amount, currency: "EUR" });

describe("money field currency: { kind: 'tenant' }", () => {
  test("update: tenant currency for the empty declared field, others keep theirs", async () => {
    const writeCalls = mountInvoice({ entityId: "inv-1" });
    await formLoaded();
    screen.getByTestId("render-edit-form");

    await typeMoney("field-price", "10.00");
    // stored value keeps its own currency; the undeclared empty field entity.defaultCurrency
    await typeMoney("field-cost", "75.00");
    await typeMoney("field-fee", "5.00");
    await submit();

    await waitFor(() => expect(writeCalls.length).toBe(1));
    const [call] = writeCalls;
    expect(call?.type).toBe("billing:write:invoice:update");
    expect(call?.payload).toEqual({
      id: "inv-1",
      version: 4,
      changes: {
        price: { amount: 1000, currency: "GBP" },
        cost: eur(7500),
        fee: eur(500),
      },
    });
  });

  test("create: declared field submits the tenant currency, untouched money omitted", async () => {
    const writeCalls = mountInvoice();
    await formLoaded();
    await typeMoney("field-price", "10.00");
    await typeMoney("field-cost", "20.00");
    await submit();

    await waitFor(() => expect(writeCalls.length).toBe(1));
    const [call] = writeCalls;
    expect(call?.type).toBe("billing:write:invoice:create");
    const payload = call?.payload as { price?: unknown; cost?: unknown; fee?: unknown };
    expect(payload.price).toEqual({ amount: 1000, currency: "GBP" });
    expect(payload.cost).toEqual(eur(2000));
    expect(payload.fee).toBeUndefined();
  });

  const configError = {
    isSuccess: false as const,
    error: {
      code: "internal",
      httpStatus: 500,
      i18nKey: "errors.internal",
      message: "internal error",
    },
  };
  const emptyCurrency = { value: "", scope: "tenant", source: "x" };

  // Every degradation path must release the form (not hang on the loading banner) and
  // fall back to entity.defaultCurrency instead of a silently wrong code.
  test.each<[string, Awaited<ReturnType<Query>>]>([
    ["config query fails", configError],
    ["config key absent (tenant-settings not installed)", { isSuccess: true, data: {} }],
    [
      "config key empty",
      { isSuccess: true, data: { "tenant-settings:config:currency": emptyCurrency } },
    ],
  ])("create: %s → form renders, declared field falls back to EUR", async (_name, res) => {
    const writeCalls = mountInvoice({
      query: async (type: string) => (type === "config:query:values" ? res : emptyList),
    });

    await formLoaded();
    await typeMoney("field-price", "7.00");
    await submit();

    await waitFor(() => expect(writeCalls.length).toBe(1));
    const payload = writeCalls[0]?.payload as { price?: unknown };
    expect(payload.price).toEqual(eur(700));
  });

  test("entity without a tenant-declared money field never calls config:query:values", async () => {
    const plainEntity = {
      defaultCurrency: "EUR",
      fields: { cost: { type: "money" } },
    } as unknown as EntityDefinition;
    const queriedTypes: string[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string) => {
        queriedTypes.push(type);
        return emptyList;
      },
    });

    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen
          schema={schemaFor("plain", plainEntity, ["cost"])}
          qn="billing:screen:plain-edit"
        />
      </DispatcherProvider>,
    );

    await waitFor(() => screen.getByTestId("render-edit-form"));
    expect(queriedTypes).not.toContain("config:query:values");
  });
});
