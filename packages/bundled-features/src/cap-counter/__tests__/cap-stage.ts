import {
  createTenantDb,
  insertOne,
  selectMany,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, WriteHandlerDef } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type * as z from "zod";
import { readRollingCapUsage } from "../book-cap-usage.ts";
import { CAP_RESERVATION_TTL_MINUTES, CapCounterQueries } from "../constants.ts";
import { createCapCounterFeature } from "../feature.ts";
import { capReservationsTable } from "../tables.ts";

export const PERIOD = "2026-07-01T00:00:00Z";
export const ROLLING_WINDOW_DAYS = 7;

type CounterRow = { capName: string; value: number; lastSoftWarnedAt: string | null };
type HandlerCtx = Parameters<WriteHandlerDef["handler"]>[1];

let lastTenantNumber = 5000;
/** Every call is a tenant of its own, so no test sees another test's rows. */
export function tenantAdmin(roles: string[] = ["TenantAdmin"]): SessionUser {
  lastTenantNumber += 1;
  return createTestUser({ id: lastTenantNumber, tenantId: testTenantId(lastTenantNumber), roles });
}
/** Like tenantAdmin, and allowed to call the increment handlers. */
export const operator = () => tenantAdmin(["TenantAdmin", "SystemAdmin"]);

export function colleagueOf(user: SessionUser, roles: string[] = ["TenantAdmin"]): SessionUser {
  return createTestUser({ id: 1, tenantId: user.tenantId, roles });
}

export function probeHandler<S extends z.ZodType>(
  name: string,
  schema: S,
  run: (ctx: HandlerCtx, payload: z.infer<S>) => Promise<unknown>,
): WriteHandlerDef {
  return {
    name,
    schema,
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const data = await run(ctx, schema.parse(event.payload));
      return { isSuccess: true as const, data: data ?? {} };
    },
  };
}

/** "200", or the status with the refusal: "429 cap_exceeded", "422 cap_reservation_settled". */
export async function outcomeOf(response: Response): Promise<string> {
  const body: { error?: { code: string; details?: { reason?: string } } } = await response.json();
  if (!body.error) return String(response.status);
  return `${response.status} ${body.error.details?.reason ?? body.error.code}`;
}

export function capStackForSuite(options: () => TestStackOptions) {
  const stack = setupTestStackForSuite(() => {
    const own = options();
    return { dbPoolMax: 10, ...own, features: [createCapCounterFeature(), ...own.features] };
  });
  const counterRow = (user: SessionUser, capName: string, periodStartIso = PERIOD) =>
    stack.http.queryOk<CounterRow | null>(
      CapCounterQueries.getCounter,
      { capName, periodStartIso },
      user,
    );
  return {
    stack,
    counterRow,
    /** undefined while nothing was ever booked. */
    counter: async (user: SessionUser, capName: string, periodStartIso = PERIOD) =>
      (await counterRow(user, capName, periodStartIso))?.value,
    rollingUsage: ({ tenantId }: SessionUser, capName: string) =>
      readRollingCapUsage(createTenantDb({ db: stack.db, tenantId }), tenantId, {
        capName,
        windowDays: ROLLING_WINDOW_DAYS,
      }),
    /** Amounts of the open reservation rows and the number of settled ones. */
    async reservations({ tenantId }: SessionUser) {
      const rows = await selectMany<{ amount: number; settledAt: unknown }>(
        stack.db,
        capReservationsTable,
        { tenantId },
      );
      const open = rows.filter((row) => row.settledAt === null);
      return { open: open.map((row) => row.amount), settled: rows.length - open.length };
    },
    /** A reservation row as a crashed process leaves it behind; whole milliseconds round-trip. */
    async insertReservation(
      { tenantId }: SessionUser,
      row: { capName: string; kind: "calendar" | "rolling"; amount: number },
      expiresInMinutes: number,
    ) {
      const id = generateId();
      const ageMinutes = CAP_RESERVATION_TTL_MINUTES - expiresInMinutes;
      const createdAt = Temporal.Instant.fromEpochMilliseconds(Date.now() - ageMinutes * 60_000);
      await insertOne(stack.db, capReservationsTable, {
        ...row,
        id,
        tenantId,
        periodStartIso: row.kind === "calendar" ? PERIOD : null,
        createdAt,
        expiresAt: createdAt.add({ minutes: CAP_RESERVATION_TTL_MINUTES }),
      });
      return { id, createdAt };
    },
    expireReservations: ({ tenantId }: SessionUser, capName: string) =>
      updateMany(
        stack.db,
        capReservationsTable,
        { expiresAt: Temporal.Now.instant().subtract({ minutes: 1 }) },
        { tenantId, capName },
      ),
  };
}
