import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { createGameGrants } from "@cosmicdrift/kumiko-gaming/grants";
import { createGameNews } from "@cosmicdrift/kumiko-gaming/news";
import { createGameSanctions } from "@cosmicdrift/kumiko-gaming/sanctions";
import { createGameSocial } from "@cosmicdrift/kumiko-gaming/social";
import { advanceStreak, EMPTY_STREAK } from "@cosmicdrift/kumiko-gaming/streaks";
import * as z from "zod";
import { findPlayer, playerEntity, playerNames, savePlayer } from "./players.ts";
import { precheckReport, REPORT_MARKS } from "./precheck.ts";

export const social = createGameSocial({
  isPlayer: async (ctx, userId) => (await findPlayer(ctx, userId)) !== undefined,
  reportReasons: ["name", "insult", "other"],
  reportMarks: REPORT_MARKS,
  onReportFiled: precheckReport,
});

// A day with more refused names than this is listed for the staff; nobody is banned by it.
export const sanctions = createGameSanctions({ dailyLimits: { refusedNames: 5 } });

const coins = z.object({ coins: z.number().int().positive() });

export const grants = createGameGrants({ content: coins });
export const news = createGameNews({
  grants,
  // English is always there; these are the further languages.
  languages: ["de"],
  gift: { schema: coins, grantOf: (gift) => gift },
  extra: z.object({}),
});

const newsText = z.object({ title: z.string().max(120), text: z.string().max(2000) });

const player = { roles: ["User"] };
const staff = { roles: ["Staff"] };
const otherPlayer = z.object({ userId: z.uuid() });

const community = defineFeature("community", (r) => {
  r.requires({ features: ["game-social", "game-sanctions", "game-news"] });
  r.entity(playerEntity);

  r.writeHandler({
    name: "set-name",
    schema: z.object({ name: z.string().max(playerNames.maxStoredLength) }),
    access: player,
    rateLimit: { per: "user", limit: 10, windowSeconds: 60 },
    handler: async (event, ctx) => {
      const checked = playerNames.check(event.payload.name);
      // A refusal succeeds as a call: a failed handler would roll the counter back.
      if (!checked.isAllowed) {
        await sanctions.report(ctx, { counts: { refusedNames: 1 } });
        return { isSuccess: true as const, data: { outcome: "refused" } };
      }
      // The checked name, not the sent one: it is cleaned.
      await savePlayer(ctx, { name: checked.name });
      return { isSuccess: true as const, data: { outcome: "saved" } };
    },
  });

  r.writeHandler({
    name: "check-in",
    schema: z.object({}),
    access: player,
    handler: async (_event, ctx) => {
      // The day comes from the server's clock, never from the phone.
      const streak = (await findPlayer(ctx, String(ctx.user.id)))?.streak ?? EMPTY_STREAK;
      const { kind, state } = advanceStreak(streak, ctx.tz.now().epochMilliseconds);
      await savePlayer(ctx, { streak: state });
      return { isSuccess: true as const, data: { kind, days: state.current } };
    },
  });

  r.writeHandler({
    name: "ask-friend",
    schema: otherPlayer,
    access: player,
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: { outcome: await social.askFriend(ctx, event.payload.userId) },
    }),
  });

  r.writeHandler({
    name: "accept-friend",
    schema: otherPlayer,
    access: player,
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: { outcome: await social.acceptFriend(ctx, { userId: event.payload.userId }) },
    }),
  });

  r.writeHandler({
    name: "block",
    schema: otherPlayer,
    access: player,
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: { outcome: await social.block(ctx, event.payload.userId) },
    }),
  });

  r.writeHandler({
    name: "report-name",
    schema: z.object({ userId: z.uuid(), reason: z.enum(["name", "insult", "other"]) }),
    access: player,
    handler: async (event, ctx) => {
      const { userId, reason } = event.payload;
      // The reported name comes from the server's data, never from the reporting client.
      const name = (await findPlayer(ctx, userId))?.name;
      const outcome = name
        ? await social.report(ctx, {
            userId,
            reason,
            subject: { kind: "player-name", id: userId },
            evidence: name,
          })
        : { kind: "not-found" as const };
      return { isSuccess: true as const, data: { outcome } };
    },
  });

  r.queryHandler({
    name: "reported-players",
    schema: z.object({ cursor: z.string().optional() }),
    access: staff,
    handler: async (event, ctx) =>
      social.listReportedPlayers(ctx, { outcome: "open", cursor: event.payload.cursor }),
  });

  r.queryHandler({
    name: "open-reports",
    schema: z.object({ cursor: z.string().optional() }),
    access: staff,
    handler: async (event, ctx) =>
      social.listReports(ctx, { outcome: "open", cursor: event.payload.cursor }),
  });

  r.writeHandler({
    name: "ban-player",
    schema: z.object({ userId: z.uuid(), reason: z.string().min(1).max(500) }),
    access: staff,
    handler: async (event, ctx) => {
      const { userId, reason } = event.payload;
      await sanctions.impose(ctx, { userId, level: "ban", reason });
      return { isSuccess: true as const, data: {} };
    },
  });

  r.queryHandler({
    name: "unusual-days",
    schema: z.object({}),
    access: staff,
    handler: async (_event, ctx) => sanctions.markedDays(ctx),
  });

  r.writeHandler({
    name: "write-news",
    schema: z.object({
      texts: z.object({ en: newsText, de: newsText.optional() }),
      gift: coins.optional(),
      // epoch milliseconds
      publishAt: z.number().int(),
      endsAt: z.number().int(),
    }),
    access: staff,
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: await news.write(ctx, { ...event.payload, extra: {} }),
    }),
  });

  r.writeHandler({
    name: "approve-news",
    schema: z.object({ id: z.uuid() }),
    access: staff,
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: await news.approve(ctx, event.payload.id),
    }),
  });

  r.queryHandler({
    name: "news",
    schema: z.object({ language: z.string().max(10) }),
    access: player,
    handler: async (event, ctx) =>
      news.visible(ctx, { language: event.payload.language, userId: String(ctx.user.id) }),
  });

  r.writeHandler({
    name: "read-news",
    schema: z.object({ ids: z.array(z.uuid()).max(20) }),
    access: player,
    handler: async (event, ctx) => {
      await news.markRead(ctx, String(ctx.user.id), event.payload.ids);
      return { isSuccess: true as const, data: {} };
    },
  });

  r.writeHandler({
    name: "collect-news-gift",
    schema: z.object({ id: z.uuid() }),
    access: player,
    handler: async (event, ctx) => ({
      isSuccess: true as const,
      data: await news.collect(ctx, String(ctx.user.id), event.payload.id),
    }),
  });
});

// Booting fails if a handler is in no list, so a new one cannot slip past a ban.
export const communityFeature = sanctions.restrictWrites(community, {
  refusedWhenMuted: ["set-name"],
  refusedWhenBanned: ["check-in", "ask-friend", "accept-friend", "collect-news-gift"],
  free: ["block", "report-name", "ban-player", "write-news", "approve-news", "read-news"],
});
