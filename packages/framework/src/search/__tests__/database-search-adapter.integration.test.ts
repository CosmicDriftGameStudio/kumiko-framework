import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  resetPiiSubjectKmsForTests,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { entityOverHttp } from "../../__tests__/framework-stage.ts";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "../../crypto/index.ts";
import { createEntity, createTextField, defineFeature } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { createDatabaseSearchAdapter } from "../database-adapter.ts";
import { searchableText } from "./search-stage.ts";

const access = { roles: ["Admin"] };
const partEntity = createEntity({
  name: "part",
  table: "read_database_search_parts",
  softDelete: true,
  fields: {
    name: searchableText,
    contact: createTextField({ maxLength: 100, personal: "self", find: "fuzzy" }),
  },
});
const partsFeature = defineFeature("parts", (r) => {
  r.crud(partEntity, { write: { access }, read: { access } });
});

const stack = setupTestStackForSuite(() => ({
  features: [partsFeature],
  extraContext: ({ db, registry }) => ({
    searchAdapter: createDatabaseSearchAdapter({ db, registry }),
  }),
}));
const parts = entityOverHttp(stack, "parts", "part");

beforeAll(() => configurePiiSubjectKms(new InMemoryKmsAdapter()));
afterAll(() => resetPiiSubjectKmsForTests());

const found = async (search: string, user = TestUsers.admin) =>
  (await parts.list(user, { search })).rows.map((row) => row["name"]).sort();

describe("database search adapter", () => {
  beforeAll(async () => {
    await parts.create({ name: "Payment API", contact: "Grace Hopper" });
    await parts.create({ name: "100% uptime_probe" });
    await parts.create({ name: "1000 uptime probe" });
    await parts.create({ name: "Payment queue" }, TestUsers.otherTenant);
    const gone = await parts.create({ name: "Payment legacy" });
    await parts.delete(gone.id);
  });

  test("finds a name by part of it, whatever the case", async () => {
    expect(await found("payment a")).toEqual(["Payment API"]);
  });

  test("shows each tenant only its own rows and no deleted ones", async () => {
    expect(await found("Payment")).toEqual(["Payment API"]);
    expect(await found("Payment", TestUsers.otherTenant)).toEqual(["Payment queue"]);
  });

  test("treats % and _ as ordinary characters", async () => {
    expect(await found("100%")).toEqual(["100% uptime_probe"]);
    expect(await found("uptime_")).toEqual(["100% uptime_probe"]);
    expect(await found("' OR 1=1 --")).toEqual([]);
  });

  test("never matches an encrypted personal field", async () => {
    expect(await found("Grace")).toEqual([]);
  });
});
