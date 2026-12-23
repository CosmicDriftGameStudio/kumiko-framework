import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { createRegistry } from "../registry.ts";
import { createWebhookContractResolver } from "../webhook-contracts.ts";
import {
  formatWebhookPayloadIssues,
  parseWebhookPayload,
  toEntityWebhookPayload,
} from "../webhook-events.ts";

const ID = "0b9c6c3a-5c1e-4a6e-9a39-2f1d6c1f7a10";

const carEntity = createEntity({
  name: "car",
  table: "webhook_cars",
  webhookEvents: true,
  fields: {
    vin: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    model: createTextField({ personal: false, reason: "test_fixture" }),
    internalNote: createTextField({ personal: false, reason: "test_fixture" }),
    owner: createTextField({ personal: "self", find: "none" }),
  },
});

const garage = defineFeature("garage", (r) => {
  r.entity(carEntity);
  r.crud(carEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
    excludeFields: { create: ["internalNote"] },
  });
  r.defineWebhookEvent({
    name: "car-sold",
    description: "A car was sold.",
    payload: z.object({ id: z.uuid(), price: z.number() }),
    version: 2,
  });
});

const registry = createRegistry([garage]);

type Definition = Parameters<FeatureRegistrar<"shop">["defineWebhookEvent"]>[0];

const definition = (rest: Partial<Definition> = {}): Definition => ({
  name: "order-paid",
  description: "An order was paid.",
  payload: z.object({ id: z.uuid() }),
  version: 1,
  ...rest,
});
const shopWith = (rest: Partial<Definition> = {}) =>
  defineFeature("shop", (r) => {
    r.defineWebhookEvent(definition(rest));
  });
const contractOf = (qn: string) => registry.getWebhookEventContract(qn);

describe("defineWebhookEvent", () => {
  test("registers a qualified, versioned contract outside the internal events", () => {
    expect(garage.webhookEvents?.["garage:car-sold"]?.version).toBe(2);
    expect(garage.events?.["garage:car-sold"]).toBeUndefined();
    expect(contractOf("garage:car-sold")).toMatchObject({
      qn: "garage:car-sold",
      origin: "declared",
      description: "A car was sold.",
    });
  });

  test("wireName defaults to the unqualified name, derived entity events keep entity.verb", () => {
    expect(contractOf("garage:car-sold")?.wireName).toBe("car-sold");
    expect(contractOf("car.created")?.wireName).toBe("car.created");
    const renamed = createRegistry([shopWith({ wireName: "order.paid" })]);
    expect(renamed.getWebhookEventContract("shop:order-paid")?.wireName).toBe("order.paid");
  });

  test("unreleased events of different features may share a name; the registry still builds", () => {
    const declare = (feature: string) =>
      defineFeature(feature, (r) => {
        r.defineWebhookEvent(definition({ name: "status-changed" }));
      });
    const both = createRegistry([declare("shop"), declare("billing")]);
    expect(both.getWebhookEventContract("shop:status-changed")?.wireName).toBe("status-changed");
    expect(both.getWebhookEventContract("billing:status-changed")?.wireName).toBe("status-changed");
  });

  const looseRow = z.looseObject({ id: z.uuid() });
  test.each<[string, z.ZodObject]>([
    ["looseObject", looseRow],
    ["passthrough", z.object({ id: z.uuid() }).passthrough()],
    ["catchall", z.object({ id: z.uuid() }).catchall(z.string())],
    ["nestedLoose", z.object({ items: z.array(looseRow).optional() })],
    ["recordValue", z.object({ byId: z.record(z.string(), looseRow) })],
    ["mapValue", z.object({ byId: z.map(z.string(), looseRow) })],
    ["setValue", z.object({ rows: z.set(looseRow) })],
    ["intersectionRight", z.object({ both: z.object({ id: z.uuid() }).and(z.looseObject({})) })],
    ["intersectionLeft", z.object({ both: z.looseObject({}).and(z.object({ id: z.uuid() })) })],
    ["lazyLoose", z.object({ row: z.lazy(() => looseRow) })],
  ])("rejects a payload schema letting undeclared keys through: %s", (_label, payload) => {
    expect(() => shopWith({ payload })).toThrow(/undeclared keys/);
  });

  test("accepts a recursive closed schema without looping", () => {
    type Node = { readonly id: string; readonly children: readonly Node[] };
    const node: z.ZodType<Node> = z.strictObject({
      id: z.uuid(),
      children: z.array(z.lazy(() => node)),
    });
    expect(() => shopWith({ payload: z.object({ tree: node }) })).not.toThrow();
  });

  test.each<[string, z.ZodObject]>([
    [
      "explicitly declared record and unknown fields",
      z.object({ customFields: z.record(z.string(), z.unknown()), meta: z.unknown() }),
    ],
    [
      "strict nested payloads",
      z.object({ id: z.uuid(), lines: z.array(z.object({ sku: z.string() })).nullable() }),
    ],
  ])("accepts %s", (_label, payload) => {
    expect(() => shopWith({ payload })).not.toThrow();
  });

  test("rejects an empty wireName", () => {
    expect(() => shopWith({ wireName: " " })).toThrow(/wireName must be a non-empty string/);
  });

  test("returns a handle carrying the qualified name", () => {
    let handleName = "";
    defineFeature("shop", (r) => {
      handleName = r.defineWebhookEvent(definition()).name;
    });
    expect(handleName).toBe("shop:order-paid");
  });

  test("getWebhookEventContracts lists declared contracts sorted by qualified name", () => {
    const feature = defineFeature("zeta", (r) => {
      r.defineWebhookEvent(definition({ name: "b-event", payload: z.object({}) }));
      r.defineWebhookEvent(definition({ name: "a-event", payload: z.object({}) }));
    });
    expect(
      createRegistry([feature, garage])
        .getWebhookEventContracts()
        .map((contract) => contract.qn),
    ).toEqual(["garage:car-sold", "zeta:a-event", "zeta:b-event"]);
  });

  test("rejects a duplicate name in the same feature", () => {
    expect(() =>
      defineFeature("dup", (r) => {
        r.defineWebhookEvent(definition());
        r.defineWebhookEvent(definition());
      }),
    ).toThrow(/already registered/);
  });

  test.each<[Record<string, unknown>, RegExp]>([
    [{ name: "NotKebab" }, /kebab-case/],
    [{ description: " " }, /description/],
    [{ payload: z.string() }, /zod object/],
    [{ version: 0 }, /positive integer/],
    [{ version: 1.5 }, /positive integer/],
  ])("rejects invalid input %#", (override, message) => {
    expect(() => shopWith(override)).toThrow(message);
  });

  test("rejects the positional call form", () => {
    expect(() =>
      defineFeature("bad", (r) => {
        // @ts-expect-error positional form is not supported
        r.defineWebhookEvent("x-y", "d.", z.object({}), 1);
      }),
    ).toThrow("[Feature bad] r.defineWebhookEvent() takes one options object");
  });
});

describe("derived entity contracts", () => {
  const shape = (qn: string) => Object.keys(contractOf(qn)?.payload.shape ?? {}).sort();

  test("created carries the releasable fields without PII and excluded fields", () => {
    expect(shape("car.created")).toEqual(["id", "model", "vin"]);
    expect(contractOf("car.created")).toMatchObject({
      origin: "entity",
      entity: "car",
      verb: "created",
      version: 1,
    });
  });

  test("updated and deleted carry the id with the changed or previous values", () => {
    expect(shape("car.updated")).toEqual(["changes", "id", "previous"]);
    expect(shape("car.deleted")).toEqual(["id", "previous"]);
  });

  test.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    [
      "carries changes and the old values of the changed keys",
      { model: "T", owner: "leak" },
      { model: "S", owner: "leak", unknownField: "x" },
    ],
    [
      "strips an id inside previous instead of failing the parse",
      { model: "T" },
      { id: ID, model: "S" },
    ],
  ])("updated %s", (_case, changes, previous) => {
    const result = parseWebhookPayload(contractOf("car.updated")!, { id: ID, changes, previous });
    expect(result).toEqual({
      ok: true,
      payload: { id: ID, changes: { model: "T" }, previous: { model: "S" } },
    });
  });

  const updatedPayload = {
    changes: { model: "T", owner: "leak" },
    previous: { id: ID, vin: "V1", owner: "leak" },
  };
  test.each<["created" | "updated" | "deleted", Record<string, unknown>]>([
    ["created", { vin: "V1", model: "T", owner: "leak" }],
    ["updated", updatedPayload],
    ["deleted", updatedPayload],
  ])("toEntityWebhookPayload maps a stored %s event and drops personal fields", (verb, payload) => {
    const result = toEntityWebhookPayload(contractOf(`car.${verb}`)!, {
      aggregateId: ID,
      payload,
    });
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toContain("leak");
    expect(result.ok && result.payload["id"]).toBe(ID);
  });

  test("unknown entity or verb has no contract", () => {
    expect(contractOf("plane.created")).toBeUndefined();
    expect(contractOf("car.renamed")).toBeUndefined();
    expect(contractOf("garage:car:created")).toBeUndefined();
  });

  describe("declared entity verbs", () => {
    const fields = { title: createTextField({ personal: false, reason: "test_fixture" }) };
    const verbs = { archived: {} };
    const withWebhooks = createEntity({
      name: "ticket",
      table: "webhook_tickets",
      webhookEvents: true,
      fields,
      verbs,
    });
    const withoutWebhooks = createEntity({ name: "note", table: "webhook_notes", fields, verbs });
    const resolver = createWebhookContractResolver([
      defineFeature("support", (r) => {
        r.entity(withWebhooks);
        r.entity(withoutWebhooks);
      }),
    ]);

    test("a declared verb derives an updated-shaped contract under its own name", () => {
      const contract = resolver.get("ticket.archived");
      expect(contract).toMatchObject({
        qn: "ticket.archived",
        wireName: "ticket.archived",
        origin: "entity",
        entity: "ticket",
        verb: "updated",
      });
      if (contract === undefined) throw new Error("expected a derived contract");
      const changed = { changes: { title: "T" }, previous: { title: "S" } };
      const result = toEntityWebhookPayload(contract, { aggregateId: ID, payload: changed });
      expect(result).toEqual({ ok: true, payload: { id: ID, ...changed } });
    });

    test("without webhookEvents there is no contract", () => {
      expect(resolver.get("note.archived")).toBeUndefined();
    });
  });
});

describe("parseWebhookPayload", () => {
  const contract = registry.getWebhookEventContract("garage:car-sold")!;

  test("strips keys the contract does not declare", () => {
    expect(parseWebhookPayload(contract, { id: ID, price: 5, email: "a@b.c" })).toEqual({
      ok: true,
      payload: { id: ID, price: 5 },
    });
  });

  test("reports every violation with its path", () => {
    const result = parseWebhookPayload(contract, { id: "nope" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.path).sort()).toEqual(["id", "price"]);
    expect(formatWebhookPayloadIssues(result.issues)).toContain("price:");
  });
});
