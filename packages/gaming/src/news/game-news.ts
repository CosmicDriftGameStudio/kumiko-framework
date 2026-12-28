import { isDeepStrictEqual } from "node:util";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { reraiseAsKumikoError, UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { GAME_GRANTS_FEATURE, gameGrantTable } from "../grants/entity.ts";
import type { GameGrants } from "../grants/game-grants.ts";
import { type GiveOutcome, type GrantContext, instantOf, systemOf } from "../grants/grant-store.ts";
import { ownTenant, type PageRequest, pageSizeOf } from "../paging.ts";
import {
  GAME_NEWS_FEATURE,
  gameNewsEntity,
  gameNewsExecutor,
  gameNewsReadEntity,
  gameNewsReadExecutor,
  gameNewsReadTable,
  gameNewsTable,
} from "./entity.ts";

export const NEWS_SOURCE_PREFIX = "news:";
export const newsSource = (id: string) => `${NEWS_SOURCE_PREFIX}${id}`;

/** Required for approval and shown wherever a language has no text of its own. */
export const NEWS_FALLBACK_LANGUAGE = "en";

export const NewsStates = {
  draft: "draft",
  scheduled: "scheduled",
  live: "live",
  ended: "ended",
} as const;
export type NewsState = (typeof NewsStates)[keyof typeof NewsStates];

const NEWS_LOCK_NAMESPACE = 0x67_6e_77_73; // 'gnws'
const NEWS_READ_LOCK_NAMESPACE = 0x67_6e_72_64; // 'gnrd'

/** A write handler's context; `approve` records the signed-in user. */
export type NewsContext = GrantContext;

export type NewsText = { readonly title: string; readonly text: string };
export type NewsTexts<Language extends string = string> = { readonly en: NewsText } & Readonly<
  Partial<Record<Language, NewsText>>
>;

export type NewsDraft<Gift, Extra, Language extends string = string> = {
  readonly texts: NewsTexts<Language>;
  readonly extra: Extra;
  readonly gift?: Gift | null;
  /** Epoch milliseconds. */
  readonly publishAt: number;
  /** Epoch milliseconds, excluded: the entry is gone from this moment on. */
  readonly endsAt: number;
};

export type NewsEntry<Gift, Extra> = {
  readonly id: string;
  readonly texts: Readonly<Record<string, NewsText>>;
  readonly extra: Extra;
  readonly gift: Gift | null;
  readonly publishAt: number;
  readonly endsAt: number;
  /** Null: a draft. */
  readonly approvedAt: number | null;
  readonly approvedBy: string | null;
  readonly state: NewsState;
  readonly readCount: number;
  readonly collectedCount: number;
};

export type NewsPage<Gift, Extra> = {
  readonly entries: readonly NewsEntry<Gift, Extra>[];
  /** Pass it back to get the next page; null after the last one. */
  readonly nextCursor: string | null;
};

export type VisibleNews<Gift, Extra> = NewsText & {
  readonly id: string;
  readonly extra: Extra;
  readonly publishAt: number;
  readonly endsAt: number;
  readonly gift: { readonly content: Gift; readonly isCollected: boolean } | null;
  readonly isRead: boolean;
};

export type GameNews<Gift, Extra, Language extends string = string> = {
  readonly feature: FeatureDefinition;
  /** Creates a draft; titles and texts may still be empty. */
  readonly write: (
    ctx: NewsContext,
    draft: NewsDraft<Gift, Extra, Language>,
  ) => Promise<
    | { readonly outcome: "written"; readonly id: string }
    | { readonly outcome: "ends-before-it-starts" }
  >;
  /** After the approval only texts and extra can change, so a correction never gives the gift twice. */
  readonly rewrite: (
    ctx: NewsContext,
    id: string,
    draft: NewsDraft<Gift, Extra, Language>,
  ) => Promise<{
    readonly outcome:
      | "rewritten"
      | "unknown"
      | "ends-before-it-starts"
      | "fixed-since-approval"
      | "incomplete";
  }>;
  readonly approve: (
    ctx: NewsContext,
    id: string,
  ) => Promise<{
    readonly outcome:
      | "approved"
      | "unknown"
      | "not-a-draft"
      | "incomplete"
      | "already-ended"
      | "too-many";
  }>;
  /**
   * Collected gifts stay with their players. The calling handler must declare
   * `agent: { risk: "high" }`, the framework refuses the deletion otherwise.
   */
  readonly remove: (
    ctx: NewsContext,
    id: string,
  ) => Promise<{ readonly outcome: "removed" | "unknown" }>;
  /** One entry as in `list`, for example to fill the form that changes it. */
  readonly get: (ctx: NewsContext, id: string) => Promise<NewsEntry<Gift, Extra> | undefined>;
  /** Every entry, the latest `publishAt` first. */
  readonly list: (ctx: NewsContext, page?: PageRequest) => Promise<NewsPage<Gift, Extra>>;
  /** The approved entries running now; without `userId` nothing is read or collected. */
  readonly visible: (
    ctx: NewsContext,
    request: { readonly language: string; readonly userId?: string },
  ) => Promise<readonly VisibleNews<Gift, Extra>[]>;
  readonly collect: (
    ctx: NewsContext,
    userId: string,
    id: string,
  ) => Promise<{ readonly outcome: GiveOutcome | "gone" }>;
  /** Remembers the entries among `ids` that are running now; others are ignored. */
  readonly markRead: (ctx: NewsContext, userId: string, ids: readonly string[]) => Promise<void>;
  /**
   * Erases what a player has read; `gameNewsUserDataFeature` does it on account deletion. The
   * calling handler must declare `agent: { risk: "high" }`, the framework refuses it otherwise.
   */
  readonly forget: (ctx: NewsContext, userId: string) => Promise<void>;
};

const textSchema = z.strictObject({ title: z.string().trim(), text: z.string().trim() });

const instantSchema = z
  .unknown()
  .transform((value) => getTemporal().Instant.from(String(value)).epochMilliseconds);

const rowSchema = z.object({
  id: z.string(),
  version: z.number(),
  texts: z.record(z.string(), textSchema),
  extra: z.unknown(),
  // jsonb columns are not nullable: no gift is stored as {}
  gift: z.object({ content: z.unknown().optional() }),
  publishAt: instantSchema,
  endsAt: instantSchema,
  approvedAt: z.union([z.null(), z.undefined(), instantSchema]).transform((at) => at ?? null),
  approvedBy: z
    .string()
    .nullish()
    .transform((value) => value ?? null),
});
type Row = z.infer<typeof rowSchema>;

const nowOf = (ctx: NewsContext) => ctx.tz.now().epochMilliseconds;
// Approvals and changes of one tenant run one after the other: the limit holds across entries.
const lockNews = (ctx: NewsContext) => ctx.db.advisoryXactLock(NEWS_LOCK_NAMESPACE, "entries");

const isIncomplete = (texts: Row["texts"]) =>
  Object.values(texts).some(({ title, text }) => title === "" || text === "");

function stateOf({ approvedAt, publishAt, endsAt }: Row, now: number): NewsState {
  if (approvedAt === null) return NewsStates.draft;
  if (now < publishAt) return NewsStates.scheduled;
  return now < endsAt ? NewsStates.live : NewsStates.ended;
}

const liveWhere = (ctx: NewsContext) => ({
  tenantId: ctx.db.tenantId,
  approvedAt: { ne: null },
  publishAt: { lte: ctx.tz.now() },
  endsAt: { gt: ctx.tz.now() },
});

async function findEntry(ctx: NewsContext, id: string) {
  if (!z.uuid().safeParse(id).success) return undefined;
  const rows = await ctx.db.selectMany(gameNewsTable, { tenantId: ctx.db.tenantId, id });
  return rows[0] ? rowSchema.parse(rows[0]) : undefined;
}

async function countBy(
  ctx: NewsContext,
  table: Parameters<NewsContext["db"]["aggregate"]>[0],
  field: string,
  values: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (values.length === 0) return new Map();
  const rows = await ctx.db.aggregate(
    table,
    { measure: { fn: "count" }, groupBy: [{ field }] },
    { tenantId: ctx.db.tenantId, [field]: values },
  );
  return new Map(rows.map(({ keys, value }) => [String(keys[0]), value ?? 0]));
}

async function readIdsOf(ctx: NewsContext, userId: string, ids: readonly string[]) {
  const rows = await ctx.db.selectMany(gameNewsReadTable, {
    tenantId: ctx.db.tenantId,
    userId,
    newsId: ids,
  });
  return new Set(rows.map((row) => String(row["newsId"])));
}

/**
 * Every function runs in the transaction of the calling handler and answers a refusal as an
 * `outcome`. The game validates who may call; texts, gift and extra are stored unencrypted, keep
 * personal data out of them.
 */
export function createGameNews<
  Content extends Record<string, unknown>,
  Gift,
  Extra,
  const Language extends string,
>(options: {
  readonly grants: Pick<GameGrants<Content>, "give" | "isGiven">;
  /** The game's languages besides English. */
  readonly languages: readonly Language[];
  readonly gift: {
    readonly schema: z.ZodType<Gift, Gift>;
    readonly grantOf: (gift: Gift) => Content;
  };
  /** What the game keeps per entry, for example a picture or where the app jumps to. */
  readonly extra: z.ZodType<Extra, Extra>;
  /** How many approved entries may run at the same moment. Default 3. */
  readonly mostVisible?: number;
}): GameNews<Gift, Extra, Language> {
  const { grants, mostVisible = 3 } = options;
  const textsSchema = z.strictObject({
    ...Object.fromEntries(options.languages.map((language) => [language, textSchema.optional()])),
    [NEWS_FALLBACK_LANGUAGE]: textSchema,
  });

  const giftOf = ({ content }: Row["gift"]): Gift | null =>
    content === undefined ? null : options.gift.schema.parse(content);

  // undefined: the entry would end before it starts
  function contentOf(draft: NewsDraft<Gift, Extra, Language>) {
    const { publishAt, endsAt } = draft;
    if (!Number.isSafeInteger(publishAt) || !Number.isSafeInteger(endsAt)) {
      throw new UnprocessableError("invalid_period");
    }
    if (endsAt <= publishAt) return undefined;
    const written = Object.entries(textsSchema.parse(draft.texts)).flatMap(([language, value]) => {
      const entry = textSchema.optional().parse(value);
      const isAbsent = !entry || (entry.title === "" && entry.text === "");
      return isAbsent && language !== NEWS_FALLBACK_LANGUAGE ? [] : [[language, entry] as const];
    });
    const sent = draft.gift ?? null;
    return {
      texts: z.record(z.string(), textSchema).parse(Object.fromEntries(written)),
      extra: options.extra.parse(draft.extra),
      gift: sent === null ? {} : { content: options.gift.schema.parse(sent) },
      publishAt,
      endsAt,
    };
  }

  async function update(ctx: NewsContext, { id, version }: Row, changes: Record<string, unknown>) {
    const updated = await gameNewsExecutor.update({ id, version, changes }, systemOf(ctx), ctx.db);
    if (!updated.isSuccess) throw reraiseAsKumikoError(updated.error);
  }

  async function entriesOf(ctx: NewsContext, rows: readonly Row[]) {
    const ids = rows.map((row) => row.id);
    const reads = await countBy(ctx, gameNewsReadTable, "newsId", ids);
    const collected = await countBy(ctx, gameGrantTable, "source", ids.map(newsSource));
    const now = nowOf(ctx);
    return rows.map((row): NewsEntry<Gift, Extra> => {
      const { version: _version, extra, gift, ...stored } = row;
      return {
        ...stored,
        extra: options.extra.parse(extra),
        gift: giftOf(gift),
        state: stateOf(row, now),
        readCount: reads.get(row.id) ?? 0,
        collectedCount: collected.get(newsSource(row.id)) ?? 0,
      };
    });
  }

  const liveEntry = async (ctx: NewsContext, id: string) => {
    const entry = await findEntry(ctx, id);
    return entry && stateOf(entry, nowOf(ctx)) === NewsStates.live ? entry : undefined;
  };

  const feature = defineFeature(GAME_NEWS_FEATURE, (r) => {
    r.describe(
      "News to players with an optional gift: the operator writes a draft in English and further languages, approves it, and players see it from its publishing moment until it ends, at most a few at a time. A gift is collected once per player, whatever the language or later corrections of the text, and reading and collecting are counted per entry. It has no handlers of its own; the game calls the functions of `createGameNews` from its own handlers and decides who may use them.",
    );
    r.uiHints({ displayLabel: "Game News", category: "operations", recommended: false });
    r.requires({ features: [GAME_GRANTS_FEATURE] });
    r.entity(gameNewsEntity);
    r.entity(gameNewsReadEntity);
  });

  return {
    feature,

    async write(ctx, draft) {
      const content = contentOf(draft);
      if (!content) return { outcome: "ends-before-it-starts" };
      const { publishAt, endsAt, ...rest } = content;
      const created = await gameNewsExecutor.create(
        {
          ...rest,
          publishAt: instantOf(publishAt),
          endsAt: instantOf(endsAt),
        },
        systemOf(ctx),
        ctx.db,
      );
      if (!created.isSuccess) throw reraiseAsKumikoError(created.error);
      return { outcome: "written", id: String(created.data.id) };
    },

    async rewrite(ctx, id, draft) {
      await lockNews(ctx);
      const entry = await findEntry(ctx, id);
      if (!entry) return { outcome: "unknown" };
      const content = contentOf(draft);
      if (!content) return { outcome: "ends-before-it-starts" };
      const { texts, extra, gift, publishAt, endsAt } = content;
      if (entry.approvedAt === null) {
        await update(ctx, entry, {
          texts,
          extra,
          gift,
          publishAt: instantOf(publishAt),
          endsAt: instantOf(endsAt),
        });
        return { outcome: "rewritten" };
      }
      // the stored gift went through JSON, which drops undefined properties
      const sentGift: unknown = parseJsonOrThrow(JSON.stringify(gift), "news gift");
      const isMoved = publishAt !== entry.publishAt || endsAt !== entry.endsAt;
      if (isMoved || !isDeepStrictEqual(sentGift, entry.gift)) {
        return { outcome: "fixed-since-approval" };
      }
      if (isIncomplete(texts)) return { outcome: "incomplete" };
      await update(ctx, entry, { texts, extra });
      return { outcome: "rewritten" };
    },

    async approve(ctx, id) {
      await lockNews(ctx);
      const entry = await findEntry(ctx, id);
      if (!entry) return { outcome: "unknown" };
      if (entry.approvedAt !== null) return { outcome: "not-a-draft" };
      if (isIncomplete(entry.texts)) return { outcome: "incomplete" };
      const { publishAt, endsAt } = entry;
      const now = nowOf(ctx);
      if (endsAt <= now) return { outcome: "already-ended" };
      // What ran before now takes no place any more.
      const from = Math.max(publishAt, now);
      const overlapping = (
        await ctx.db.selectMany(gameNewsTable, {
          tenantId: ctx.db.tenantId,
          approvedAt: { ne: null },
          publishAt: { lt: instantOf(endsAt) },
          endsAt: { gt: instantOf(from) },
        })
      ).map((row) => rowSchema.parse(row));
      // the number of running entries only rises when one of them starts
      const isFull = [from, ...overlapping.map((other) => other.publishAt)]
        .filter((moment) => moment >= from)
        .some(
          (moment) =>
            overlapping.filter((other) => other.publishAt <= moment && moment < other.endsAt)
              .length >= mostVisible,
        );
      if (isFull) return { outcome: "too-many" };
      await update(ctx, entry, { approvedAt: ctx.tz.now(), approvedBy: String(ctx.user.id) });
      return { outcome: "approved" };
    },

    async remove(ctx, id) {
      await lockNews(ctx);
      const entry = await findEntry(ctx, id);
      if (!entry) return { outcome: "unknown" };
      const removed = await gameNewsExecutor.delete({ id: entry.id }, systemOf(ctx), ctx.db);
      if (!removed.isSuccess) throw reraiseAsKumikoError(removed.error);
      return { outcome: "removed" };
    },

    async get(ctx, id) {
      const row = await findEntry(ctx, id);
      return row && (await entriesOf(ctx, [row]))[0];
    },

    async list(ctx, page = {}) {
      const result = await gameNewsExecutor.list(
        {
          filters: [ownTenant(ctx.db.tenantId)],
          sort: "publishAt",
          sortDirection: "desc",
          limit: pageSizeOf(page.limit),
          ...(page.cursor !== undefined && { cursor: page.cursor }),
        },
        systemOf(ctx),
        ctx.db,
      );
      const rows = result.rows.map((row) => rowSchema.parse(row));
      return { entries: await entriesOf(ctx, rows), nextCursor: result.nextCursor };
    },

    async visible(ctx, { language, userId }) {
      const rows = (
        await ctx.db.selectMany(gameNewsTable, liveWhere(ctx), {
          orderBy: [
            { col: "publishAt", direction: "desc" },
            { col: "id", direction: "desc" },
          ],
          limit: mostVisible,
        })
      ).map((row) => rowSchema.parse(row));
      const read =
        userId === undefined
          ? new Set<string>()
          : await readIdsOf(
              ctx,
              userId,
              rows.map((row) => row.id),
            );
      const shown: VisibleNews<Gift, Extra>[] = [];
      for (const { id, texts, extra, gift, publishAt, endsAt } of rows) {
        const own = Object.hasOwn(texts, language) ? texts[language] : undefined;
        const { title, text } = textSchema.parse(own ?? texts[NEWS_FALLBACK_LANGUAGE]);
        const content = giftOf(gift);
        const isCollected =
          content !== null &&
          userId !== undefined &&
          (await grants.isGiven(ctx, userId, newsSource(id)));
        shown.push({
          id,
          title,
          text,
          extra: options.extra.parse(extra),
          publishAt,
          endsAt,
          gift: content === null ? null : { content, isCollected },
          isRead: read.has(id),
        });
      }
      return shown;
    },

    async collect(ctx, userId, id) {
      const entry = await liveEntry(ctx, id);
      const gift = entry ? giftOf(entry.gift) : null;
      if (!entry || gift === null) return { outcome: "gone" };
      // The stored id: the sent one may be spelled in capitals and would count as another gift.
      const source = newsSource(entry.id);
      return { outcome: await grants.give(ctx, userId, source, options.gift.grantOf(gift)) };
    },

    async markRead(ctx, userId, ids) {
      const uuids = ids.filter((id) => z.uuid().safeParse(id).success);
      if (uuids.length === 0) return;
      const live = await ctx.db.selectMany(gameNewsTable, { ...liveWhere(ctx), id: uuids });
      if (live.length === 0) return;
      // The unique index alone would not do: its violation aborts the caller's whole transaction.
      await ctx.db.advisoryXactLock(NEWS_READ_LOCK_NAMESPACE, userId);
      const liveIds = live.map((row) => String(row["id"]));
      const known = await readIdsOf(ctx, userId, liveIds);
      for (const newsId of liveIds.filter((id) => !known.has(id))) {
        const created = await gameNewsReadExecutor.create(
          { userId, newsId },
          systemOf(ctx),
          ctx.db,
        );
        if (!created.isSuccess) throw reraiseAsKumikoError(created.error);
      }
    },

    async forget(ctx, userId) {
      await ctx.db.advisoryXactLock(NEWS_READ_LOCK_NAMESPACE, userId);
      const rows = await ctx.db.selectMany(gameNewsReadTable, {
        tenantId: ctx.db.tenantId,
        userId,
      });
      for (const row of rows) {
        const forgotten = await gameNewsReadExecutor.forget(
          { id: String(row["id"]) },
          systemOf(ctx),
          ctx.db,
        );
        if (!forgotten.isSuccess) throw reraiseAsKumikoError(forgotten.error);
      }
    },
  };
}
