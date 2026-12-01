import {
  type DbConnection,
  fetchOne,
  insertOne,
  withSessionAdvisoryLock,
} from "@cosmicdrift/kumiko-framework/db";
import { createEsOperationsTable, esOperationsTable } from "@cosmicdrift/kumiko-framework/es-ops";

export const KEYED_BOOT_SEED_LOCK_KEY = 0x6b_62_73_64; // 'kbsd'

/** "done" writes the marker; "retry" runs the seed again on the next boot. */
export type BootSeedOutcome = "done" | "retry";

/** A seed that runs until it reports "done", then never again. The marker lives in
 *  kumiko_es_operations under `boot-seed:<key>`, so the app needs no migration. */
export type KeyedBootSeed<Args extends readonly unknown[]> = {
  readonly key: string;
  readonly run: (...args: Args) => Promise<BootSeedOutcome>;
};

export type BootSeedEntry<Args extends readonly unknown[]> =
  | ((...args: Args) => Promise<void>)
  | KeyedBootSeed<Args>;

function isKeyedBootSeed<Args extends readonly unknown[]>(
  entry: BootSeedEntry<Args>,
): entry is KeyedBootSeed<Args> {
  return typeof entry !== "function";
}

function markerId(key: string): string {
  return `boot-seed:${key}`;
}

export function assertUniqueBootSeedKeys<Args extends readonly unknown[]>(
  entries: readonly BootSeedEntry<Args>[],
): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!isKeyedBootSeed(entry)) continue;
    if (entry.key === "") throw new Error("boot seed: key must not be empty.");
    if (seen.has(entry.key)) {
      throw new Error(`boot seed: key "${entry.key}" is used by more than one seed.`);
    }
    seen.add(entry.key);
  }
}

async function hasMarker(db: DbConnection, key: string): Promise<boolean> {
  return (await fetchOne(db, esOperationsTable, { id: markerId(key) })) !== undefined;
}

// A throw leaves no marker, so the boot fails the way a plain seed failure does and the seed
// runs again on the next boot. The seed runs outside a transaction: it writes through the
// dispatcher, which opens its own.
async function runKeyedSeedOnce<Args extends readonly unknown[]>(
  db: DbConnection,
  seed: KeyedBootSeed<Args>,
  args: Args,
): Promise<void> {
  // Cheap exit for the common boot, without taking the lock.
  if (await hasMarker(db, seed.key)) return;
  await withSessionAdvisoryLock(db, KEYED_BOOT_SEED_LOCK_KEY, async () => {
    // A peer replica may have finished while this one waited for the lock.
    if (await hasMarker(db, seed.key)) return;
    const startedAt = performance.now();
    if ((await seed.run(...args)) !== "done") return;
    await insertOne(db, esOperationsTable, {
      id: markerId(seed.key),
      operationType: "boot-seed",
      durationMs: Math.round(performance.now() - startedAt),
      appliedBy: "boot",
    });
  });
}

/** Runs plain seeds on every boot and keyed seeds until they report "done". */
export async function runBootSeedEntries<Args extends readonly unknown[]>(
  db: DbConnection,
  entries: readonly BootSeedEntry<Args>[],
  args: Args,
): Promise<void> {
  assertUniqueBootSeedKeys(entries);
  if (entries.some(isKeyedBootSeed)) await createEsOperationsTable(db);
  for (const entry of entries) {
    if (isKeyedBootSeed(entry)) await runKeyedSeedOnce(db, entry, args);
    else await entry(...args);
  }
}
