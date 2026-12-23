import { describe, expect, test } from "bun:test";
import { createEntity, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { ConsumerLagError } from "@cosmicdrift/kumiko-framework/pipeline";
import { emptyStackBeforeEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { runStreamRetention } from "../run-stream-retention.ts";
import { businessText, daysFromNow, retentionSuite } from "./retention-stage.ts";

const fields = { label: businessText() };
const previewEntity = createEntity({
  name: "sr-preview",
  table: "read_sr_preview",
  fields,
  streamRetention: { keepFor: "30d" },
});
const keptEntity = createEntity({ name: "sr-kept", table: "read_sr_kept", fields });

const { stack, as } = retentionSuite({
  features: [
    defineFeature("sr-fixtures", (r) => {
      r.entity(previewEntity);
      r.entity(keptEntity);
    }),
  ],
});
emptyStackBeforeEachTest(stack);

describe("runStreamRetention", () => {
  async function seedBoth() {
    const { seed, rows, eventCount } = as();
    await seed(previewEntity, { label: "draft" }, 0);
    await seed(keptEntity, { label: "kept" }, 0);
    const stored = async (entity: typeof previewEntity | typeof keptEntity) => ({
      events: await eventCount(entity),
      rows: (await rows(entity)).length,
    });
    return async () => ({ preview: await stored(previewEntity), kept: await stored(keptEntity) });
  }
  const pruneAfter = (days: number) =>
    runStreamRetention({ db: stack.db, registry: stack.registry, now: daysFromNow(days) });
  const one = { events: 1, rows: 1 };
  const gone = { events: 0, rows: 0 };

  test("keeps streams younger than keepFor", async () => {
    const stored = await seedBoth();
    await stack.eventDispatcher?.runOnce();

    expect(await pruneAfter(1)).toEqual({ deletedEvents: 0, deletedRows: 0 });
    expect(await stored()).toEqual({ preview: one, kept: one });
  });

  test("prunes stream and row after keepFor, entities without the setting stay", async () => {
    const stored = await seedBoth();
    await stack.eventDispatcher?.runOnce();

    expect((await pruneAfter(31)).deletedRows).toBe(1);
    expect(await stored()).toEqual({ preview: gone, kept: one });
  });

  test("refuses to prune while an event consumer lags and deletes nothing", async () => {
    const stored = await seedBoth();

    await expect(pruneAfter(31)).rejects.toThrow(ConsumerLagError);
    expect(await stored()).toEqual({ preview: one, kept: one });
  });
});
