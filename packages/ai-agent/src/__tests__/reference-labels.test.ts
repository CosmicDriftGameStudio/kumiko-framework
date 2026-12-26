// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  createEntity,
  createTextField,
  type EntityDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import * as z from "zod";
import { referenceLabelFromRecord } from "../reference-label-lookup.ts";
import { MAX_REFERENCE_VALUES_PER_FIELD, resolveReferenceLabels } from "../reference-labels.ts";
import { nameLabelFromData } from "../written-records.ts";

describe("referenceLabelFromRecord", () => {
  const vehicle = { make: "Volvo", model: "V60", year: 2021, name: "Fallback" };

  test("joins the configured fields in order, numbers included", () => {
    expect(referenceLabelFromRecord(vehicle, ["make", "model", "year"])).toBe("Volvo V60 2021");
  });

  test("skips empty and erased fields", () => {
    const record = { make: "Volvo", model: "", year: PII_ERASED_SENTINEL };
    expect(referenceLabelFromRecord(record, ["make", "model", "year"])).toBe("Volvo");
  });

  test("falls back to name when the configured fields are all empty or absent", () => {
    expect(referenceLabelFromRecord({ name: "Fallback", make: "" }, ["make"])).toBe("Fallback");
    expect(referenceLabelFromRecord(vehicle, undefined)).toBe("Fallback");
  });

  test("returns nothing when no label can be built", () => {
    expect(referenceLabelFromRecord({ vin: "X" }, ["make"])).toBeUndefined();
  });

  test("an erased name is no label, so the id stays", () => {
    expect(referenceLabelFromRecord({ name: PII_ERASED_SENTINEL }, undefined)).toBeUndefined();
    expect(nameLabelFromData({ name: PII_ERASED_SENTINEL, title: "Kept" })).toBe("Kept");
  });

  test("strips link brackets and caps the label at 120 code points", () => {
    expect(referenceLabelFromRecord({ name: "[a](b)" }, undefined)).toBe("ab");
    const long = referenceLabelFromRecord({ make: "😀".repeat(200) }, ["make"]);
    expect(Array.from(long ?? "")).toHaveLength(120);
  });
});

describe("resolveReferenceLabels keeps personal fields out of the label", () => {
  const CONTACT_ID = "9b2f1d3e-6a4c-4f7e-8d10-2c5b7a9e4f31";
  const contactEntity: EntityDefinition = createEntity({
    name: "contact",
    table: "label_contacts",
    fields: {
      name: createTextField({ required: true, personal: "self", find: "none" }),
      company: createTextField({ required: true, personal: false, reason: "test_fixture" }),
      department: createTextField({ personal: "tenant", find: "none" }),
      nickname: createTextField({ personal: { of: "id" }, find: "none" }),
      mentor: createTextField({ personal: { of: "mentorId" }, find: "none" }),
    },
  });
  const visitSchema = z.object({ contactId: z.uuid().meta({ references: "contact" }) });
  const registry = {
    getAllWriteHandlers: () => new Map([["visit:write:visit:create", { schema: visitSchema }]]),
    getAllQueryHandlers: () => new Map([["visit:query:contact:detail", {}]]),
    getHandlerEntity: () => "contact",
    getEntity: (name: string) => (name === "contact" ? contactEntity : undefined),
  };
  const dispatcher: ToolDispatcher = {
    query: async () => ({
      id: CONTACT_ID,
      name: "Erika Mustermann",
      company: "Acme",
      department: "Sales",
      nickname: "Erika",
      mentor: "Max",
    }),
    write: async () => ({ isSuccess: true, data: {} }),
  };
  const user = createTestUser({ roles: [] });
  const resolve = (labelFields?: Record<string, readonly string[]>) =>
    resolveReferenceLabels(
      { registry, dispatcher, user, ...(labelFields !== undefined && { labelFields }) },
      { handlerQn: "visit:write:visit:create", input: { contactId: CONTACT_ID } },
    );

  test("a personal field named in the label fields is left out", async () => {
    expect(await resolve({ "visit:contact": ["name", "company"] })).toEqual({
      contactId: { id: CONTACT_ID, label: "Acme" },
    });
  });

  test("a tenant-owned field stays usable, record- and user-owned ones are left out", async () => {
    expect(
      await resolve({ "visit:contact": ["nickname", "mentor", "department", "company"] }),
    ).toEqual({ contactId: { id: CONTACT_ID, label: "Sales Acme" } });
  });

  test("a personal name does not come back through the name fallback", async () => {
    expect(await resolve({ "visit:contact": ["name"] })).toBeUndefined();
  });
});

describe("resolveReferenceLabels for by and multiple references", () => {
  const planSchema = z.object({
    contractNumber: z.string().meta({ references: { entity: "contract", by: "number" } }),
    contractIds: z.array(z.string().meta({ references: "contract" })),
    contractNumbers: z.array(z.string().meta({ references: { entity: "contract", by: "number" } })),
    lines: z.preprocess(
      (value) => value,
      z.array(z.object({ contractId: z.string().meta({ references: "contract" }) })).optional(),
    ),
  });
  const contracts = [
    { id: "id-1", number: "C-1", name: "Alpha" },
    { id: "id-2", number: "C-2", name: "Beta" },
    { id: "id-3", number: "C-DUP", name: "Gamma" },
    { id: "id-4", number: "C-DUP", name: "Delta" },
  ];
  const registry = {
    getAllWriteHandlers: () => new Map([["plan:write:plan:create", { schema: planSchema }]]),
    getAllQueryHandlers: () =>
      new Map([
        ["plan:query:contract:detail", {}],
        ["plan:query:contract:list", {}],
      ]),
    getHandlerEntity: () => "contract",
    getEntity: () => undefined,
  };
  const user = createTestUser({ roles: [] });
  const queries: Array<{ type: string; payload: unknown }> = [];
  type ListPayload = { filters: [{ field: string; value: string | readonly string[] }] };

  function dispatcherWith(list: (payload: ListPayload) => unknown): ToolDispatcher {
    return {
      query: async (type, payload) => {
        queries.push({ type, payload });
        if (type.endsWith(":list")) return list(payload as never);
        const id = (payload as { id: string }).id;
        return contracts.find((contract) => contract.id === id);
      },
      write: async () => ({ isSuccess: true, data: {} }),
    };
  }
  const honestList = (payload: ListPayload) => {
    const [{ field, value }] = payload.filters;
    const wanted = Array.isArray(value) ? value : [value];
    return {
      rows: contracts.filter((contract) =>
        wanted.includes(contract[field as keyof typeof contract]),
      ),
    };
  };
  const resolve = (dispatcher: ToolDispatcher, input: Record<string, unknown>) =>
    resolveReferenceLabels(
      { registry, dispatcher, user },
      { handlerQn: "plan:write:plan:create", input },
    );

  test("a by reference is looked up through the list query as the caller", async () => {
    queries.length = 0;
    const references = await resolve(dispatcherWith(honestList), { contractNumber: "C-2" });
    expect(references).toEqual({ contractNumber: { id: "C-2", label: "Beta" } });
    expect(queries).toEqual([
      {
        type: "plan:query:contract:list",
        payload: { filters: [{ field: "number", op: "eq", value: "C-2" }], limit: 2 },
      },
    ]);
  });

  test("references inside a list of objects are named under the list and field name", async () => {
    const lines = [{ contractId: "id-1" }, { contractId: "id-3" }, { contractId: "id-1" }];
    expect(await resolve(dispatcherWith(honestList), { lines })).toEqual({
      "lines.contractId": [
        { id: "id-1", label: "Alpha" },
        { id: "id-3", label: "Gamma" },
      ],
    });
  });

  test("a by value shared by two records gets no label", async () => {
    expect(await resolve(dispatcherWith(honestList), { contractNumber: "C-DUP" })).toBeUndefined();
  });

  test("a list that ignores the filter cannot hand out an unrelated record", async () => {
    const ignoresFilter = () => ({ rows: [contracts[0]] });
    expect(await resolve(dispatcherWith(ignoresFilter), { contractNumber: "C-2" })).toBeUndefined();
  });

  test("a failing list query leaves the raw value", async () => {
    const failing = () => {
      throw new Error("boom");
    };
    expect(await resolve(dispatcherWith(failing), { contractNumber: "C-2" })).toBeUndefined();
  });

  test("a multiple field labels each resolvable element and skips the rest", async () => {
    const references = await resolve(dispatcherWith(honestList), {
      contractIds: ["id-1", "missing", "id-2"],
      contractNumbers: ["C-1", "C-DUP"],
    });
    expect(references).toEqual({
      contractIds: [
        { id: "id-1", label: "Alpha" },
        { id: "id-2", label: "Beta" },
      ],
      contractNumbers: [{ id: "C-1", label: "Alpha" }],
    });
  });

  test("elements beyond the cap keep their raw value", async () => {
    queries.length = 0;
    const ids = Array.from({ length: MAX_REFERENCE_VALUES_PER_FIELD + 3 }, () => "id-1");
    const references = await resolve(dispatcherWith(honestList), { contractIds: ids });
    expect(references?.["contractIds"]).toHaveLength(MAX_REFERENCE_VALUES_PER_FIELD);
  });

  test("all values of a multiple field are looked up with one list query", async () => {
    queries.length = 0;
    const ids = Array.from({ length: MAX_REFERENCE_VALUES_PER_FIELD }, (_, index) => `id-${index}`);
    const everyIdExists = (payload: ListPayload) => ({
      rows: [payload.filters[0].value].flat().map((id) => ({ id, name: id })),
    });
    await resolve(dispatcherWith(everyIdExists), { contractIds: ids });
    expect(queries).toEqual([
      {
        type: "plan:query:contract:list",
        payload: {
          filters: [{ field: "id", op: "in", value: ids }],
          limit: MAX_REFERENCE_VALUES_PER_FIELD * 2,
        },
      },
    ]);
  });

  test("a batch from a list that ignores the filter labels no unrelated row", async () => {
    const ignoresFilter = () => ({ rows: contracts });
    expect(
      await resolve(dispatcherWith(ignoresFilter), { contractIds: ["id-1", "missing"] }),
    ).toEqual({ contractIds: [{ id: "id-1", label: "Alpha" }] });
    expect(
      await resolve(dispatcherWith(ignoresFilter), { contractNumbers: ["C-1", "C-9"] }),
    ).toBeUndefined();
  });

  test("a value the batch list does not return is still labeled through the detail query", async () => {
    queries.length = 0;
    const hidesDefaultFiltered = (payload: ListPayload) => {
      const rows = (honestList(payload) as { rows: typeof contracts }).rows;
      return { rows: rows.filter((contract) => contract.id !== "id-2") };
    };
    const references = await resolve(dispatcherWith(hidesDefaultFiltered), {
      contractIds: ["id-1", "id-2"],
    });
    expect(references).toEqual({
      contractIds: [
        { id: "id-1", label: "Alpha" },
        { id: "id-2", label: "Beta" },
      ],
    });
    expect(queries.map((query) => query.type)).toEqual([
      "plan:query:contract:list",
      "plan:query:contract:detail",
    ]);
  });

  test("a truncated batch leaves business keys unlabeled", async () => {
    const fullPage = () => ({ rows: contracts });
    expect(
      await resolve(dispatcherWith(fullPage), { contractNumbers: ["C-1", "C-2"] }),
    ).toBeUndefined();
  });
});

describe("resolveReferenceLabels batches id lookups only when list and detail share access", () => {
  const planSchema = z.object({
    contractIds: z.array(z.string().meta({ references: "contract" })),
  });
  const contracts = [
    { id: "id-1", name: "Alpha" },
    { id: "id-2", name: "Beta" },
  ];
  const user = createTestUser({ roles: [] });

  function registryWith(listAccess: unknown, detailAccess: unknown) {
    const handlers = new Map<string, unknown>([
      ["plan:query:contract:list", { access: listAccess }],
      ["plan:query:contract:detail", { access: detailAccess }],
    ]);
    return {
      getAllWriteHandlers: () => new Map([["plan:write:plan:create", { schema: planSchema }]]),
      getAllQueryHandlers: () => handlers,
      getHandlerEntity: () => "contract",
      getEntity: () => undefined,
    };
  }

  async function queryTypesFor(listAccess: unknown, detailAccess: unknown): Promise<string[]> {
    const types: string[] = [];
    const dispatcher: ToolDispatcher = {
      query: async (type, payload) => {
        types.push(type);
        if (type.endsWith(":list")) return { rows: contracts };
        return contracts.find((contract) => contract.id === (payload as { id: string }).id);
      },
      write: async () => ({ isSuccess: true, data: {} }),
    };
    await resolveReferenceLabels(
      { registry: registryWith(listAccess, detailAccess), dispatcher, user },
      { handlerQn: "plan:write:plan:create", input: { contractIds: ["id-1", "id-2"] } },
    );
    return types;
  }

  test("a list that is open to more roles than the detail query is not used", async () => {
    expect(await queryTypesFor({ roles: ["User", "Guest"] }, { roles: ["User"] })).toEqual([
      "plan:query:contract:detail",
      "plan:query:contract:detail",
    ]);
  });

  test("the same access, whatever the role order, gives one batch query", async () => {
    expect(await queryTypesFor({ roles: ["User", "Admin"] }, { roles: ["Admin", "User"] })).toEqual(
      ["plan:query:contract:list"],
    );
  });
});
