import { afterEach, beforeEach } from "bun:test";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  KeyErasedError,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { type DbRunner, selectMany, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, WriteHandlerDef } from "@cosmicdrift/kumiko-framework/engine";
import {
  eventsTable,
  runSeedWritesAt,
  SEED_MODE_ENV,
} from "@cosmicdrift/kumiko-framework/event-store";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-framework/internal/testing";
import type { JobMeta } from "@cosmicdrift/kumiko-framework/jobs";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import type * as z from "zod";
import { resetEventStore, type TestStack } from "../stack/index.ts";
import { withEnv } from "./with-env.ts";

// Above the numbers tests pick by hand for testTenantId.
let lastTenantNumber = 500_000;

/** A user in a tenant of its own per call: tests share one stack and never see each other's rows. */
export function userOfNewTenant(roles: readonly string[] = ["TenantAdmin"]): SessionUser {
  lastTenantNumber += 1;
  return createTestUser({
    id: lastTenantNumber,
    tenantId: testTenantId(lastTenantNumber),
    roles: [...roles],
  });
}

/** Another user in the tenant of `user`. */
export function colleagueOf(
  user: SessionUser,
  roles: readonly string[] = ["TenantAdmin"],
): SessionUser {
  lastTenantNumber += 1;
  return createTestUser({ id: lastTenantNumber, tenantId: user.tenantId, roles: [...roles] });
}

/** A write handler that only runs `run` and answers with what it returns. */
export function probeWriteHandler<S extends z.ZodType>(
  name: string,
  schema: S,
  run: (
    ctx: Parameters<WriteHandlerDef["handler"]>[1],
    payload: z.infer<S>,
    user: SessionUser,
  ) => Promise<unknown>,
  roles: readonly string[] = ["TenantAdmin"],
): WriteHandlerDef {
  return {
    name,
    schema,
    access: { roles: [...roles] },
    handler: async (event, ctx) => {
      const data = await run(ctx, schema.parse(event.payload), event.user);
      return { isSuccess: true, data: data ?? {} };
    },
  };
}

/** "200", or the status with the refusal: "429 cap_exceeded", "422 already_settled". */
export async function outcomeOf(response: Response): Promise<string> {
  const body: { error?: { code: string; details?: { reason?: string } } } = await response.json();
  if (!body.error) return String(response.status);
  return `${response.status} ${body.error.details?.reason ?? body.error.code}`;
}

export type StoredTestEvent = {
  readonly type: string;
  readonly aggregateId: string;
  readonly version: number;
  readonly payload: Record<string, unknown>;
};

/** Stored events, oldest first, e.g. `storedEvents(stack.db, { aggregateId })`. */
export function storedEvents(
  db: DbRunner,
  where: WhereObject,
): Promise<readonly StoredTestEvent[]> {
  return selectMany<StoredTestEvent>(db, eventsTable, where, {
    orderBy: { col: "id", direction: "asc" },
  });
}

/** Starts a job of a stack set up with `jobs` and waits until it and everything it triggered is done. */
export async function runJob(
  stack: TestStack,
  name: string,
  payload: Record<string, unknown> = {},
  meta?: JobMeta,
): Promise<void> {
  if (!stack.jobRunner) throw new Error(`"${name}" needs a stack set up with the jobs option`);
  await stack.jobRunner.dispatch(name, payload, meta);
  await stack.drainJobs();
}

/**
 * Runs `write` as if at `instant`: its events are stored with that date. Await each call before the
 * next one, the seed mode it switches on meanwhile is process-wide.
 */
export function writtenAt<T>(instant: Temporal.Instant, write: () => Promise<T>): Promise<T> {
  return withEnv({ [SEED_MODE_ENV]: "1" }, () => runSeedWritesAt(instant, write));
}

/** Empties the event store and every projection and store table before each test. For suites that count rows; others use `userOfNewTenant`. */
export function emptyStackBeforeEachTest(stack: TestStack): void {
  beforeEach(async () => {
    stack.events.reset();
    const { registry } = stack;
    const tables = [
      ...[...registry.getAllProjections().values()].map(({ table }) => table),
      ...[...registry.getAllMultiStreamProjections().values()].flatMap(({ table }) => table ?? []),
      ...[...registry.getAllStoreTables().values()].map(({ meta }) => meta),
    ];
    await resetEventStore(stack, tables);
  });
}

/** Subject keys in memory, new for every test and switched off after it. */
export function subjectKeysForEachTest() {
  let kms: InMemoryKmsAdapter;
  beforeEach(() => {
    kms = new InMemoryKmsAdapter();
    configurePiiSubjectKms(kms);
  });
  afterEach(() => resetPiiSubjectKmsForTests());
  return {
    createKey: (subject: SubjectId) => kms.createKey(subject),
    async keyState(subject: SubjectId): Promise<"usable" | "erased"> {
      try {
        await kms.getKey(subject);
        return "usable";
      } catch (error) {
        if (error instanceof KeyErasedError) return "erased";
        throw error;
      }
    },
  };
}
