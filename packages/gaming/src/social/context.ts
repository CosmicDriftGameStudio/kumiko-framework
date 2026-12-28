import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { compareByCodepoint } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";

/** What a query handler, a write handler and a job all have. */
export type SocialReadContext = { readonly db: TenantDb };
/** A handler's context; the functions that take it act for the signed-in user. */
export type SocialContext = SocialReadContext & Pick<HandlerContext, "tz" | "user">;

/** Says whether an id belongs to a player of the game. */
export type IsPlayer = (ctx: SocialContext, userId: string) => Promise<boolean>;

export type Limit = number | "unlimited";

export type ImportOutcome = "imported" | "already-there" | "self";

const FORMER_ID_NAMESPACE = "8d0c6f1e-2b7a-4f3d-9a51-6c4e0b9d7a12";

// Not the former id itself: the game's own entity may still hold an event stream under it.
export const idFromFormer = (ctx: SocialReadContext, kind: string, formerId: string) =>
  Bun.randomUUIDv5(`${kind}:${ctx.db.tenantId}:${formerId}`, FORMER_ID_NAMESPACE);

export const isUuid = (text: string) => z.uuid().safeParse(text).success;

const SOCIAL_LOCK_NAMESPACE = 0x67_73_6f_63; // 'gsoc'

// Sorted, so that two players acting on each other at once queue up instead of deadlocking.
export async function lockPlayers(ctx: SocialReadContext, ...userIds: string[]): Promise<void> {
  for (const userId of userIds.toSorted(compareByCodepoint)) {
    await ctx.db.advisoryXactLock(SOCIAL_LOCK_NAMESPACE, userId);
  }
}

export const pairOf = (ctx: SocialReadContext, one: string, other: string) => ({
  tenantId: ctx.db.tenantId,
  userA: one < other ? one : other,
  userB: one < other ? other : one,
});

export const instantOf = (epochMs: number) => getTemporal().Instant.fromEpochMilliseconds(epochMs);

export const instantSchema = z
  .unknown()
  .transform((value) => getTemporal().Instant.from(String(value)).epochMilliseconds);
