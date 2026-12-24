import {
  configuredPiiSubjectKms,
  decryptPiiFieldValues,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import { type DbRunner, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { snapshotsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { probeWriteHandler, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";

async function decryptDeep(value: unknown, field: string): Promise<unknown> {
  if (isPiiCiphertext(value)) {
    const kms = configuredPiiSubjectKms();
    if (!kms) throw new Error("the stored events are encrypted but no KMS is configured");
    const plain = await decryptPiiFieldValues({ [field]: value }, [field], kms, {
      requestId: "test:readable-events",
    });
    return plain[field];
  }
  if (Array.isArray(value)) return Promise.all(value.map((item) => decryptDeep(item, field)));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    await Promise.all(
      Object.entries(value).map(async ([key, item]) => [key, await decryptDeep(item, key)]),
    ),
  );
}

/** Everything the stored events of one aggregate still give away with the keys that are left. */
export async function readableEventsOf(db: DbRunner, aggregateId: string): Promise<string> {
  const events = await storedEvents(db, { aggregateId });
  if (events.length === 0) throw new Error(`no stored events of ${aggregateId}`);
  return JSON.stringify(
    await decryptDeep(
      events.map((event) => event.payload),
      "payload",
    ),
  );
}

/** The state an erasure left behind while it destroyed the record key instead of the row's own user key. */
export async function eraseOnlyRecordKey(entity: string, id: string): Promise<void> {
  await configuredPiiSubjectKms()?.eraseKey(
    { kind: "record", entity, id },
    { requestId: "test:old-erasure", eraseReason: "test:old-erasure" },
  );
}

/** The key store after an erasure whose database transaction was rolled back: key gone, row still there. */
export async function eraseUserKey(userId: string): Promise<void> {
  await configuredPiiSubjectKms()?.eraseKey(
    { kind: "user", userId },
    { requestId: "test:rolled-back-erasure", eraseReason: "test:rolled-back-erasure" },
  );
}

/** Lets a suite snapshot a stream of its features through the same call an app handler uses. */
export const snapshotFeature = defineFeature("snapshot-probe", (r) => {
  r.writeHandler(
    probeWriteHandler(
      "take-snapshot",
      z.object({ aggregateId: z.string(), aggregateType: z.string() }),
      (ctx, stream) => ctx.events.snapshot({ ...stream, version: 1, state: { name: "Ada" } }),
    ),
  );
});

export async function storeSnapshot(
  stack: TestStack,
  user: SessionUser,
  aggregateType: string,
  aggregateId: string,
): Promise<void> {
  await stack.http.writeOk(
    "snapshot-probe:write:take-snapshot",
    { aggregateId, aggregateType },
    user,
  );
}

export const snapshotCountOf = async (db: DbRunner, aggregateId: string): Promise<number> =>
  (await selectMany(db, snapshotsTable, { aggregateId })).length;
