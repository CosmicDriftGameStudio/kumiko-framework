// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
import { describe, expect, test } from "bun:test";
import type { ToolDispatcher } from "@cosmicdrift/kumiko-bundled-features/agent-tools";
import {
  createEntity,
  createTextField,
  type EntityDefinition,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { restrictAnswerLinks } from "../lib/markdown.ts";
import {
  linkedRecordKeys,
  NO_WRITTEN_RECORDS,
  resolveWrittenRecords,
  type WrittenRecordLabelsRegistry,
} from "../written-record-labels.ts";

const USER: SessionUser = createTestUser({ roles: [] });
const VISIT_ID = "9b2f1d3e-6a4c-4f7e-8d10-2c5b7a9e4f31";

const visitPlanEntity: EntityDefinition = createEntity({
  name: "visit-plan",
  table: "label_visit_plans",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "test_fixture" }),
    contactName: createTextField({ personal: "self", find: "none" }),
    region: createTextField({ personal: "tenant", find: "none" }),
  },
});

function registryWith(options: {
  readonly entity: string;
  readonly detailFor?: string;
  readonly withDetailQuery?: boolean;
  readonly definition?: EntityDefinition;
}): WrittenRecordLabelsRegistry {
  const detailQn = `visits:query:${options.entity}:detail`;
  return {
    getAllWriteHandlers: () => new Map(),
    getAllQueryHandlers: () => new Map(options.withDetailQuery === false ? [] : [[detailQn, {}]]),
    getHandlerEntity: () => options.entity,
    getEntity: () => options.definition ?? visitPlanEntity,
    getAllScreens: () =>
      new Map(
        options.detailFor === undefined
          ? []
          : [["visits:screen:detail", { detailFor: options.detailFor }]],
      ),
  };
}

function dispatcherReturning(read: () => Promise<unknown>): ToolDispatcher {
  return { query: read, write: async () => ({ isSuccess: true, data: {} }) };
}

const readable = dispatcherReturning(async () => ({ id: VISIT_ID, name: "Plan Nord" }));

describe("resolveWrittenRecords", () => {
  test("a record with a detail query and a detailFor screen is linked with its read label", async () => {
    const summary = await resolveWrittenRecords(
      {
        registry: registryWith({ entity: "visit-plan", detailFor: "visit-plan" }),
        dispatcher: readable,
        user: USER,
      },
      [{ entity: "visit-plan", id: VISIT_ID, dataLabel: "Fallback" }],
    );
    expect(summary).toEqual({
      named: [{ kind: "linked", entity: "visit-plan", id: VISIT_ID, label: "Plan Nord" }],
      unnamedCounts: [],
    });
  });

  test("a denied read falls back to the data label from the write result", async () => {
    const denied = dispatcherReturning(async () => {
      throw new Error("denied");
    });
    const summary = await resolveWrittenRecords(
      {
        registry: registryWith({ entity: "visit-plan", detailFor: "visit-plan" }),
        dispatcher: denied,
        user: USER,
      },
      [{ entity: "visit-plan", id: VISIT_ID, dataLabel: "From write" }],
    );
    expect(summary.named).toEqual([
      { kind: "linked", entity: "visit-plan", id: VISIT_ID, label: "From write" },
    ]);
  });

  test("a denied read without a data label counts the record as unnamed and never names its id", async () => {
    const denied = dispatcherReturning(async () => {
      throw new Error("denied");
    });
    const summary = await resolveWrittenRecords(
      {
        registry: registryWith({ entity: "visit-plan", detailFor: "visit-plan" }),
        dispatcher: denied,
        user: USER,
      },
      [{ entity: "visit-plan", id: VISIT_ID }],
    );
    expect(summary).toEqual({ named: [], unnamedCounts: [{ entity: "visit-plan", count: 1 }] });
  });

  test("an entity without a detail query is named by its data label only", async () => {
    const summary = await resolveWrittenRecords(
      {
        registry: registryWith({ entity: "visit-plan", withDetailQuery: false }),
        dispatcher: readable,
        user: USER,
      },
      [{ entity: "visit-plan", id: VISIT_ID, dataLabel: "From write" }],
    );
    expect(summary.named).toEqual([
      { kind: "named", entity: "visit-plan", id: VISIT_ID, label: "From write" },
    ]);
  });

  test("a readable record without a detailFor screen is named, not linked", async () => {
    const summary = await resolveWrittenRecords(
      { registry: registryWith({ entity: "visit-plan" }), dispatcher: readable, user: USER },
      [{ entity: "visit-plan", id: VISIT_ID }],
    );
    expect(summary.named).toEqual([
      { kind: "named", entity: "visit-plan", id: VISIT_ID, label: "Plan Nord" },
    ]);
    expect(linkedRecordKeys(summary).size).toBe(0);
  });

  test("a camelCase entity with a matching detailFor is linked and its key passes the answer-link policy", async () => {
    const registry = registryWith({ entity: "visit-plan", detailFor: "visit-plan" });
    const summary = await resolveWrittenRecords({ registry, dispatcher: readable, user: USER }, [
      { entity: "visitPlan", id: VISIT_ID },
    ]);
    expect(summary.named[0]?.kind).toBe("linked");
    const answer = `Created [Plan Nord](record:visitPlan/${VISIT_ID}).`;
    const kept = restrictAnswerLinks(answer, {
      recordKeys: linkedRecordKeys(summary),
      userUrls: new Set(),
    });
    expect(kept).toBe(answer);
  });

  test("personal fields of the entity never reach the label, tenant-owned ones do", async () => {
    const dispatcher = dispatcherReturning(async () => ({
      id: VISIT_ID,
      contactName: "Erika Mustermann",
      region: "Nord",
    }));
    const summary = await resolveWrittenRecords(
      {
        registry: registryWith({ entity: "visit-plan", detailFor: "visit-plan" }),
        dispatcher,
        user: USER,
        labelFields: { "visits:visit-plan": ["contactName", "region"] },
      },
      [{ entity: "visit-plan", id: VISIT_ID }],
    );
    expect(summary.named[0]?.label).toBe("Nord");
  });

  test("a write-result name from a personal field never stands in for an unreadable record", async () => {
    const personalNameEntity = createEntity({
      name: "personal-name",
      table: "label_personal_names",
      fields: { name: createTextField({ personal: "self", find: "none" }) },
    });
    const denied = dispatcherReturning(async () => {
      throw new Error("denied");
    });
    for (const withDetailQuery of [true, false]) {
      const summary = await resolveWrittenRecords(
        {
          registry: registryWith({
            entity: "visit-plan",
            withDetailQuery,
            definition: personalNameEntity,
          }),
          dispatcher: denied,
          user: USER,
        },
        [{ entity: "visit-plan", id: VISIT_ID, dataLabel: "Erika Mustermann" }],
      );
      expect(summary).toEqual({ named: [], unnamedCounts: [{ entity: "visit-plan", count: 1 }] });
    }
  });

  test("no records resolve to the empty summary", async () => {
    const summary = await resolveWrittenRecords(
      { registry: registryWith({ entity: "visit-plan" }), dispatcher: readable, user: USER },
      [],
    );
    expect(summary).toEqual(NO_WRITTEN_RECORDS);
  });
});
