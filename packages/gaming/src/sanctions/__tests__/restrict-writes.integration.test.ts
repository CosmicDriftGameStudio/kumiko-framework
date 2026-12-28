import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  defineFeature,
  defineWriteHandler,
  validateBoot,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { GAME_SANCTIONS_FEATURE, GameSanctionLevels } from "../entity.ts";
import { createGameSanctions } from "../game-sanctions.ts";

const sanctions = createGameSanctions({ dailyLimits: { points: 1 } });
const open = { openToAll: { reason: "test handler acting for the caller" } };

const handler = (name: string) =>
  defineWriteHandler({
    name,
    schema: z.object({}),
    access: open,
    description: "Does nothing.",
    agent: { expose: false },
    handler: async () => ({ isSuccess: true as const, data: {} }),
  });

const town = defineFeature("test-town", (r) => {
  r.describe("The game's calls.");
  r.requires({ features: [GAME_SANCTIONS_FEATURE] });
  r.writeHandler(handler("say"));
  r.writeHandler(handler("play"));
  r.writeHandler(handler("leave"));
  r.writeHandler(
    defineWriteHandler({
      name: "impose",
      schema: z.object({ userId: z.string(), level: z.enum(GameSanctionLevels) }),
      access: open,
      description: "Sanctions a player.",
      agent: { expose: false },
      handler: async (event, ctx) => {
        await sanctions.impose(ctx, { ...event.payload, reason: "spam" });
        return { isSuccess: true as const, data: {} };
      },
    }),
  );
});

const rules = {
  refusedWhenMuted: ["say"],
  refusedWhenBanned: ["play"],
  free: ["leave", "impose"],
};
const restricted = sanctions.restrictWrites(town, rules);

const shipped = defineFeature("test-shipped", (r) => {
  r.describe("Calls of an app that knows no refusal error.");
  r.requires({ features: [GAME_SANCTIONS_FEATURE] });
  r.writeHandler(handler("say"));
  r.writeHandler(
    defineWriteHandler({
      name: "profile",
      schema: z.object({ name: z.string().optional(), team: z.string().optional() }),
      access: open,
      description: "Changes name and team.",
      agent: { expose: false },
      handler: async () => ({ isSuccess: true as const, data: { isSaved: true } }),
    }),
  );
});
const profileSchema = z.object({ name: z.string().optional() });
const storedNames = new Map<string, string>();
const answered = sanctions.restrictWrites(shipped, {
  refusedWhenMuted: [
    "say",
    {
      name: "profile",
      when: async (input, ctx) => {
        const { name } = profileSchema.parse(input);
        return name !== undefined && name !== storedNames.get(ctx.user.id);
      },
    },
  ],
  refusedWhenBanned: [],
  free: [],
  answerRefused: ({ event, level, restriction }, ctx, input) => ({
    refused: level,
    until: restriction.mutedUntil,
    call: event.type,
    player: ctx.user.id,
    input,
  }),
});

let stack: TestStack;
const tenantId = testTenantId(1900);
const user = (number: number) =>
  createTestUser({ id: 190_000 + number, roles: ["User"], tenantId });

beforeAll(async () => {
  stack = await setupTestStack({ features: [sanctions.feature, restricted, answered] });
});

afterAll(async () => {
  await stack.cleanup();
});

async function sanctioned(number: number, level: "mute" | "ban") {
  const player = user(number);
  await stack.http.writeOk("test-town:write:impose", { userId: player.id, level }, user(99));
  return player;
}

const reasonOf = async (name: string, as: ReturnType<typeof user>) =>
  (await stack.http.writeErr(`test-town:write:${name}`, {}, as)).details;

describe("restrictWrites", () => {
  test("a muted player is refused what is listed for muted only", async () => {
    const player = await sanctioned(1, "mute");
    expect(await reasonOf("say", player)).toMatchObject({ reason: "player_muted" });
    await stack.http.writeOk("test-town:write:play", {}, player);
    await stack.http.writeOk("test-town:write:leave", {}, player);
  });

  test("a banned player is refused everything but the free calls", async () => {
    const player = await sanctioned(2, "ban");
    expect(await reasonOf("say", player)).toMatchObject({ reason: "player_banned" });
    expect(await reasonOf("play", player)).toMatchObject({ reason: "player_banned" });
    await stack.http.writeOk("test-town:write:leave", {}, player);
  });

  test("a game may answer a refused call with its own success", async () => {
    const say = "test-shipped:write:say";
    const muted = await sanctioned(3, "mute");
    expect(await stack.http.writeOk(say, {}, muted)).toEqual({
      refused: "mute",
      until: null,
      call: say,
      player: muted.id,
      input: {},
    });
    const banned = await sanctioned(4, "ban");
    expect(await stack.http.writeOk(say, {}, banned)).toMatchObject({ refused: "ban" });
    expect(await stack.http.writeOk(say, {}, user(5))).toEqual({});
  });

  test("a conditional entry refuses only the input its condition names", async () => {
    const profile = "test-shipped:write:profile";
    const muted = await sanctioned(6, "mute");
    expect(await stack.http.writeOk(profile, { team: "red" }, muted)).toEqual({ isSaved: true });
    expect(await stack.http.writeOk(profile, { name: "Zed", team: "red" }, muted)).toMatchObject({
      refused: "mute",
      input: { name: "Zed", team: "red" },
    });
    expect(await stack.http.writeOk(profile, { name: "Zed" }, user(7))).toEqual({ isSaved: true });
  });

  test("a condition reads the stored state: confirming an unchanged value goes through", async () => {
    const profile = "test-shipped:write:profile";
    const muted = await sanctioned(8, "mute");
    storedNames.set(muted.id, "Zed");
    expect(await stack.http.writeOk(profile, { name: "Zed" }, muted)).toEqual({ isSaved: true });
    expect(await stack.http.writeOk(profile, { name: "Zork" }, muted)).toMatchObject({
      refused: "mute",
    });
  });

  test("a write handler in no list, in two or unknown stops the start", () => {
    const without = { ...rules, free: ["impose"] };
    expect(() => sanctions.restrictWrites(town, without)).toThrow('"leave" is in no list');
    const twice = { ...rules, free: ["leave", "impose", "say"] };
    expect(() => sanctions.restrictWrites(town, twice)).toThrow('"say" is listed twice');
    const unknown = { ...rules, free: ["leave", "impose", "sing"] };
    expect(() => sanctions.restrictWrites(town, unknown)).toThrow('"sing" does not exist');
  });

  test("a refused call with a beforeTransaction phase stops the start, a free one may have it", () => {
    const paid = defineFeature("test-paid", (r) => {
      r.requires({ features: [GAME_SANCTIONS_FEATURE] });
      r.writeHandler(
        defineWriteHandler({
          name: "render",
          schema: z.object({}),
          access: open,
          description: "Calls a paid service first.",
          agent: { expose: false },
          beforeTransaction: async () => ({ isSuccess: true as const, data: {} }),
          handler: async () => ({ isSuccess: true as const, data: {} }),
        }),
      );
    });
    const listedIn = (list: "refusedWhenMuted" | "refusedWhenBanned" | "free") => () =>
      sanctions.restrictWrites(paid, {
        refusedWhenMuted: [],
        refusedWhenBanned: [],
        free: [],
        [list]: ["render"],
      });
    expect(listedIn("refusedWhenMuted")).toThrow('"render" has a beforeTransaction phase');
    expect(listedIn("refusedWhenBanned")).toThrow('"render" has a beforeTransaction phase');
    expect(listedIn("free")).not.toThrow();
  });

  test("booting fails when the feature is mounted without restrictWrites", () => {
    expect(() => validateBoot([sanctions.feature, restricted])).not.toThrow();
    expect(() => validateBoot([sanctions.feature, town])).toThrow(
      "mount these features through restrictWrites: test-town",
    );
    expect(() => validateBoot([sanctions.feature])).toThrow("no mounted feature");
  });
});
