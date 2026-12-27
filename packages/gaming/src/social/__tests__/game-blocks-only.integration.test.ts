import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { GAME_REPORT_ENTITY_NAME } from "../entity.ts";
import { createGameSocial } from "../game-social.ts";
import { gameReportDeleteHook, gameReportExportHook } from "../user-data-feature.ts";
import { createHandlerGame } from "./handler-game.ts";

const social = createGameSocial({ isPlayer: async () => true, maxBlocks: 1 });
const game = createHandlerGame();
const tenantId = testTenantId(2100);

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({ features: [social.feature, game.feature] });
});

afterAll(async () => {
  await stack.cleanup();
});

const user = (id: number) => createTestUser({ id, roles: ["User"], tenantId });

describe("game social: blocking without reports", () => {
  test("has no report entity, job or report functions", () => {
    expect(stack.registry.getEntity(GAME_REPORT_ENTITY_NAME)).toBeUndefined();
    expect(Object.keys(social.feature.jobs)).toEqual([]);
    expect(Object.keys(social.feature.writeHandlers)).toEqual([]);
    expect("report" in social).toBe(false);
  });

  test("blocks, within its limit", async () => {
    const [one, two, three] = [user(1), user(2), user(3)];
    const block = (other: ReturnType<typeof user>) =>
      game.run(stack, one, (ctx) => social.block(ctx, other.id));
    expect(await block(two)).toBe("blocked");
    expect(await block(three)).toBe("too-many-blocks");
    expect(await game.run(stack, two, (ctx) => social.askFriend(ctx, one.id))).toBe("unavailable");
  });

  test("the report hooks of the user data feature do nothing", async () => {
    const hookCtx = {
      db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
      registry: stack.registry,
      tenantId,
      userId: user(1).id,
    };
    expect(await gameReportExportHook(hookCtx)).toBeNull();
    await gameReportDeleteHook(hookCtx, "delete");
  });
});
