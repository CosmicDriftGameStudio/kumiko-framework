// The in-process token API of an app's own authorization server: issue, rekey, revoke and look up
// `mcp` tokens without a user session, called from an r.httpRoute through deps.dispatch. The app
// allows no other kind.
import { describe, expect, test } from "bun:test";
import {
  type DbTx,
  executeRawQuery,
  selectMany,
  updateMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { storedEvents, userOfNewTenant, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { USER_STATUS } from "../../user/schema/user.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import { mintPatToken } from "../hash.ts";
import { createPatResolver } from "../resolver.ts";
import { apiTokenTable } from "../schema/api-token.ts";
import {
  PatSystemApi,
  type PatSystemIssueResult,
  type PatSystemRekeyResult,
} from "../system-api.ts";
import {
  DEFAULT_MCP_TOKENS_PER_USER,
  MCP_TOKEN_PREFIX,
  PAT_FEATURE,
  PatErrors,
  PatHandlers,
  PatQueries,
  PatSystemHandlers,
  PatSystemQueries,
} from "../web/constants.ts";
import { signedIn, tokenStackForSuite } from "./token-stage.ts";

type SystemCall = { type: string; payload: unknown; tenantId: TenantId };

// Stands in for an authorization server's token endpoint: anonymous, no user session.
const probeFeature = defineFeature("pat-system-probe", (r) => {
  for (const kind of ["write", "query"] as const) {
    r.httpRoute({
      method: "POST",
      path: `/pat-probe/${kind}`,
      anonymous: true,
      systemDispatch: {
        reason: "Test token endpoint that mints and rotates MCP tokens without a user session",
        allow: [...Object.values(PatSystemHandlers), ...Object.values(PatSystemQueries)],
      },
      handler: async (c, deps) => {
        const { type, payload, tenantId }: SystemCall = await c.req.json();
        return c.json(await deps.dispatch[kind](type, payload, { as: "system", tenantId }));
      },
    });
  }
});

const stage = tokenStackForSuite({
  tokens: { kinds: ["mcp"] },
  features: () => [probeFeature],
});
const { stack, member, tokensOf } = stage;

async function callAsSystem(kind: "write" | "query", call: SystemCall) {
  const response = await stack.http.raw("POST", `/pat-probe/${kind}`, call);
  expect(response.status).toBe(200);
  return response.json();
}

/** For `user` in their tenant: the data of the write, or the reason of the refusal. */
async function write(
  { qualifiedName: type }: { readonly qualifiedName: string },
  { id: userId, tenantId }: SessionUser,
  payload: object,
): Promise<unknown> {
  const answer: { isSuccess: boolean; data?: unknown; error?: { details?: { reason?: string } } } =
    await callAsSystem("write", { type, payload: { userId, ...payload }, tenantId });
  return answer.isSuccess ? answer.data : `refused: ${answer.error?.details?.reason}`;
}

const issuePayload = { scopes: ["tokens:read"], ttlSeconds: 3600, label: "Claude" };
const issue = (user: SessionUser, extra: object = {}) =>
  write(PatSystemApi.issue, user, { ...issuePayload, ...extra });
const rekey = (user: SessionUser, tokenId: string) =>
  write(PatSystemApi.rekey, user, { tokenId, ttlSeconds: 3600 });
const revoke = (user: SessionUser, tokenId: string) =>
  write(PatSystemApi.revoke, user, { tokenId });

const isMinted = (result: unknown): result is PatSystemIssueResult & PatSystemRekeyResult =>
  typeof result === "object" && result !== null && "rawToken" in result;
async function minted(pending: Promise<unknown>) {
  const result = await pending;
  if (!isMinted(result)) throw new Error(`no token: ${String(result)}`);
  return result;
}

// Queries answer the bare result, not the write envelope.
const ask = (
  { qualifiedName: type }: { readonly qualifiedName: string },
  { tenantId }: SessionUser,
  payload: object,
): Promise<unknown> => callAsSystem("query", { type, payload, tenantId });
const unrevoked = (user: SessionUser, tokenId: string) =>
  ask(PatSystemApi.unrevokedIds, user, { userId: user.id, tokenIds: [tokenId] });
const canIssue = (user: SessionUser) => ask(PatSystemApi.canIssue, user, { userId: user.id });

const mcpStatus = async (token: string) =>
  (await stage.request("POST", "/api/mcp", token, { jsonrpc: "2.0", id: 1, method: "tools/list" }))
    .status;

const inAnotherTenant = (user: SessionUser) => ({ ...user, tenantId: userOfNewTenant().tenantId });

describe("issue", () => {
  test("mints an mcp token that works on /api/mcp and shows up in the member's list", async () => {
    const owner = await member();
    const { tokenId, rawToken } = await minted(issue(owner, { label: "Claude Desktop" }));
    expect(rawToken).toStartWith(MCP_TOKEN_PREFIX);
    expect(await mcpStatus(rawToken)).toBe(200);
    const listed = { id: tokenId, name: "Claude Desktop", status: "active" };
    expect(await tokensOf(owner)).toMatchObject([listed]);
  });

  test("refuses a non-member, a scope outside the catalog and a too long lifetime", async () => {
    const owner = await member();
    expect(await issue(inAnotherTenant(owner))).toBe(`refused: ${PatErrors.notAMember}`);
    for (const scope of ["nope:read", "constructor:read"]) {
      const refused = await issue(owner, { scopes: [scope] });
      expect(refused).toBe(`refused: ${PatErrors.unknownScope}`);
    }
    const tooLong = await issue(owner, { ttlSeconds: 91 * 86_400 });
    expect(tooLong).toBe(`refused: ${PatErrors.mcpLifetimeTooLong}`);
  });

  test("the limit per user counts only active tokens, and canIssue names it", async () => {
    const owner = await member();
    expect(await canIssue(owner)).toEqual({ ok: true });
    const notAMember = { ok: false, reason: PatErrors.notAMember };
    expect(await canIssue(inAnotherTenant(owner))).toEqual(notAMember);
    expect(await tokensOf(owner)).toEqual([]);

    const expiresAt = getTemporal().Now.instant().subtract({ hours: 24 });
    await stage.storeToken(owner, { kind: "mcp", expiresAt });
    const first = await minted(issue(owner));
    for (let i = 1; i < DEFAULT_MCP_TOKENS_PER_USER; i++) await minted(issue(owner));
    expect(await issue(owner)).toBe(`refused: ${PatErrors.mcpTokenLimitReached}`);
    const limitReached = { ok: false, reason: PatErrors.mcpTokenLimitReached };
    expect(await canIssue(owner)).toEqual(limitReached);

    expect(await revoke(owner, first.tokenId)).toEqual({ revoked: true });
    await minted(issue(owner));
  });
});

describe("rekey", () => {
  test("keeps the row, kills the old secret, and the new one works on /api/mcp", async () => {
    const owner = await member();
    const issued = await minted(issue(owner));
    const { rawToken } = await minted(rekey(owner, issued.tokenId));
    expect(rawToken).not.toBe(issued.rawToken);
    expect([await mcpStatus(issued.rawToken), await mcpStatus(rawToken)]).toEqual([401, 200]);
    expect((await tokensOf(owner)).map(({ id }) => id)).toEqual([issued.tokenId]);
  });

  test("closes the open streams of the old secret and spares those of other tokens", async () => {
    const owner = await member();
    const { tokenId } = await minted(issue(owner));
    const closed: string[] = [];
    const unsubscribers = [tokenId, "another-token"].map((patTokenId) =>
      stack.sseBroker.subscribeAccessInvalidation(owner.id, () => void closed.push(patTokenId), {
        patTokenId,
      }),
    );
    try {
      await minted(rekey(owner, tokenId));
      await stack.eventDispatcher?.runOnce();
      expect(closed).toEqual([tokenId]);
    } finally {
      for (const unsubscribe of unsubscribers) unsubscribe();
    }
  });

  test("also works after the token expired: the refresh case", async () => {
    const owner = await member();
    const issued = await minted(issue(owner));
    await stage.expireToken(issued.tokenId);
    expect(await mcpStatus(issued.rawToken)).toBe(401);
    const { rawToken } = await minted(rekey(owner, issued.tokenId));
    expect([await mcpStatus(rawToken), await mcpStatus(issued.rawToken)]).toEqual([200, 401]);
  });

  test("two that both read the old secret: exactly one wins", async () => {
    const owner = await member();
    const { tokenId } = await minted(issue(owner));
    const updatesWaitingForTheRow = () =>
      executeRawQuery(
        stack.db,
        `SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        [],
      );
    let rekeys: Promise<unknown>[] = [];
    // The lock lets both read the row and stops both at the update. Without it one can finish
    // before the other reads, and then both rightly succeed, one after the other.
    await stack.db.begin(async (tx: DbTx) => {
      await executeRawQuery(tx, "SELECT 1 FROM store_api_tokens WHERE id = $1 FOR UPDATE", [
        tokenId,
      ]);
      rekeys = [rekey(owner, tokenId), rekey(owner, tokenId)];
      await waitFor(async () => (await updatesWaitingForTheRow()).length === 2);
    });
    const results = await Promise.all(rekeys);
    expect(results.filter(isMinted)).toHaveLength(1);
    expect(results).toContain(`refused: ${PatErrors.tokenNotActive}`);
  });

  test("is refused once the member is no longer active in the tenant", async () => {
    const owner = await member();
    const { tokenId } = await minted(issue(owner));
    await updateUserViaEventStore(stack.db, owner.id, { status: USER_STATUS.Restricted });
    expect(await rekey(owner, tokenId)).toBe(`refused: ${PatErrors.notAMember}`);
  });

  test("issue and rekey write to the token's stream, issue with its details", async () => {
    const owner = await member();
    const { tokenId, expiresAt } = await minted(issue(owner));
    await minted(rekey(owner, tokenId));
    expect(await storedEvents(stack.db, { aggregateId: tokenId })).toMatchObject([
      {
        type: "personal-access-tokens:event:pat-issued",
        payload: { kind: "mcp", scopes: ["tokens:read"], expiresAt },
      },
      { type: "personal-access-tokens:event:pat-rekeyed" },
    ]);
  });
});

describe("revoke and lookup", () => {
  test("revoke takes effect at once; rekey of a revoked token is refused", async () => {
    const owner = await member();
    const { tokenId, rawToken } = await minted(issue(owner));
    expect(await unrevoked(owner, tokenId)).toEqual({ tokenIds: [tokenId] });
    await revoke(owner, tokenId);
    expect(await mcpStatus(rawToken)).toBe(401);
    expect(await unrevoked(owner, tokenId)).toEqual({ tokenIds: [] });
    expect(await rekey(owner, tokenId)).toBe(`refused: ${PatErrors.tokenNotActive}`);
  });

  test("rekey and revoke with another user's id leave the token alone", async () => {
    const owner = await member();
    const colleague = await member({ tenants: [owner.tenantId] });
    const { tokenId, rawToken } = await minted(issue(owner));
    expect(await rekey(colleague, tokenId)).toBe(`refused: ${PatErrors.tokenNotActive}`);
    expect(await revoke(colleague, tokenId)).toEqual({ revoked: false });
    expect(await unrevoked(colleague, tokenId)).toEqual({ tokenIds: [] });
    expect(await unrevoked(owner, tokenId)).toEqual({ tokenIds: [tokenId] });
    expect(await mcpStatus(rawToken)).toBe(200);
  });

  test("revoke leaves a token of another kind alone", async () => {
    const owner = await member();
    const { id } = await stage.storeToken(owner, { kind: "api" });
    expect(await revoke(owner, id)).toEqual({ revoked: false });
    expect((await stage.tokenRow(id)).revokedAt).toBeNull();
  });

  test("findByRawToken answers the token id, null for an unknown secret", async () => {
    const owner = await member();
    const { tokenId, rawToken } = await minted(issue(owner));
    const find = (secret: string) => ask(PatSystemApi.findByRawToken, owner, { rawToken: secret });
    expect(await find(rawToken)).toEqual({ tokenId, userId: owner.id });
    expect(await find(mintPatToken("mcp").raw)).toBeNull();
  });

  test("unrevokedIds keeps an expired token; deleteEnded only the owner's ended", async () => {
    const owner = await member();
    const colleague = await member({ tenants: [owner.tenantId] });
    const live = await minted(issue(owner));
    const expired = await minted(issue(owner));
    const revoked = await minted(issue(owner));
    await stage.expireToken(expired.tokenId);
    await revoke(owner, revoked.tokenId);
    expect(await unrevoked(owner, expired.tokenId)).toEqual({ tokenIds: [expired.tokenId] });

    const tokenIds = [live.tokenId, expired.tokenId, revoked.tokenId];
    const deleteEnded = (user: SessionUser) => write(PatSystemApi.deleteEnded, user, { tokenIds });
    expect(await deleteEnded(colleague)).toEqual({ deleted: 0 });
    expect(await deleteEnded(owner)).toEqual({ deleted: 2 });
    const rows = await selectMany<{ id: string }>(stack.db, apiTokenTable, { userId: owner.id });
    expect(rows.map(({ id }) => id)).toEqual([live.tokenId]);
  });
});

describe("what stays closed", () => {
  test("an issued token is refused on /api/query", async () => {
    const { rawToken } = await minted(issue(await member()));
    expect((await stage.queryWith(rawToken, PatQueries.mine)).status).toBe(403);
  });

  test("the system handlers answer 404 over /api/write and /api/query", async () => {
    const user = signedIn(await member());
    const revocation = { tokenId: generateId() };
    const write = await stack.http.writeErr(PatSystemHandlers.revoke, revocation, user);
    const lookup = { rawToken: mintPatToken("mcp").raw };
    const query = await stack.http.queryErr(PatSystemQueries.findByRawToken, lookup, user);
    expect([write.httpStatus, query.httpStatus]).toEqual([404, 404]);
  });

  test("a user cannot create an api token; without a kind the allowed one is minted", async () => {
    const owner = await member();
    const refused = await stack.http.writeErr(
      PatHandlers.create,
      { name: "x", scopes: ["tokens:read"], kind: "api" },
      signedIn(owner),
    );
    expect(refused).toMatchObject({
      httpStatus: 422,
      details: { reason: PatErrors.kindNotAllowed, kind: "api" },
    });
    expect((await stage.mint(owner)).token).toStartWith(MCP_TOKEN_PREFIX);
  });

  test("a stored api token stops resolving once kinds leaves api out", async () => {
    const { id, token } = await stage.storeToken(await member(), { kind: "api" });
    const refusals: { tokenId: string; reason: string }[] = [];
    const deps = {
      db: stack.db,
      scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
      effectiveFeatures: () => new Set([PAT_FEATURE]),
      onTokenRefused: ({ tokenId, reason }: { tokenId: string; reason: string }) => {
        refusals.push({ tokenId, reason });
      },
    };
    expect((await createPatResolver(deps)(token))?.pat?.kind).toBe("api");
    expect(await createPatResolver({ ...deps, kinds: ["mcp"] })(token)).toBeNull();
    expect(refusals).toEqual([{ tokenId: id, reason: "kind_not_allowed" }]);
  });

  test("a token whose prefix contradicts its stored kind does not resolve", async () => {
    const { id, token } = await stage.storeToken(await member(), { kind: "api" });
    const resolve = createPatResolver({
      db: stack.db,
      scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
      effectiveFeatures: () => new Set([PAT_FEATURE]),
      kinds: ["api", "mcp"],
    });
    expect((await resolve(token))?.pat?.kind).toBe("api");
    await updateMany(stack.db, apiTokenTable, { kind: "mcp" }, { id });
    expect(await resolve(token)).toBeNull();
  });
});
