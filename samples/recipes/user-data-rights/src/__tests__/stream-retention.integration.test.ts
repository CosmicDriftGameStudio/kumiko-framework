// runStreamRetention is public API: an app test drives the stream pruning with its own `now`
// and checks that the stream and the row of an entity with streamRetention are gone.

import { expect, test } from "bun:test";
import {
  createDataRetentionFeature,
  runStreamRetention,
} from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import {
  setupTestStackForSuite,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { previewSnapshotEntity, previewSnapshotsFeature } from "../preview-snapshots";

const stack = setupTestStackForSuite(() => ({
  features: [createDataRetentionFeature(), previewSnapshotsFeature],
}));

test("after keepFor + 1 day the stream and the row are gone", async () => {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "preview-snapshots:write:preview-snapshot:create",
    { title: "draft preview" },
    userOfNewTenant(["Admin"]),
  );
  await stack.eventDispatcher?.runOnce();

  const now = getTemporal().Now.instant();
  const result = await runStreamRetention({
    db: stack.db,
    registry: stack.registry,
    now: now.add({ hours: 31 * 24 }),
  });

  expect(result.deletedRows).toBe(1);
  expect(await storedEvents(stack.db, { aggregateId: id })).toEqual([]);
  expect(await selectMany(stack.db, buildEntityTable(previewSnapshotEntity), { id })).toEqual([]);
});
