import { describe, expect, test } from "bun:test";
import { defineFeature } from "../../engine/define-feature.ts";
import { createEntity, createTextField } from "../../engine/factories.ts";
import { createRegistry } from "../../engine/registry.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { requestContext } from "../request-context.ts";
import { createSseRowSource } from "../sse-row-source.ts";

const registry = createRegistry([
  defineFeature("demo", (r) => {
    r.crud(
      createEntity({
        name: "thing",
        table: "row_source_things",
        fields: { title: createTextField({ personal: false, reason: "test_fixture" }) },
      }),
      { write: { access: { roles: ["Admin"] } }, read: { access: { roles: ["Admin"] } } },
    );
  }),
]);

describe("createSseRowSource", () => {
  test("a load that runs into its timeout is cancelled and costs only the row", async () => {
    let signal: AbortSignal | undefined;
    const source = createSseRowSource({
      registry,
      windowMs: 0,
      loadTimeoutMs: 1,
      query: () => {
        signal = requestContext.get()?.signal;
        return new Promise(() => {});
      },
    });

    expect(source.mayCarryRow(TestUsers.admin, "thing")).toBe(true);
    expect(await source.loadRow(TestUsers.admin, "thing", "id-1", 1)).toBeUndefined();
    expect(signal?.aborted).toBe(true);
  });
});
