// Access tokens of OAuth mailboxes live in memory only: they are minted from the stored refresh
// token, once per account however many polls ask, and reused until shortly before they expire. A
// rotated refresh token replaces the stored one, encrypted, and no token text reaches a log or a
// response.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany, transaction } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  runInRowLevelSecurityScope,
  systemScopedRunner,
  tenantRowLevelSecurityScope,
  tenantScopedSecrets,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTestMasterKeyProvider, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { createTestDb, type TestDb, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { requireCredentialSecretOnFetch } from "../../inbound-provider-inmemory/feature.ts";
import { createSecretsContext, tenantSecretsTable } from "../../secrets/index.ts";
import {
  createOAuthAccessTokenManager,
  InboundAuthError,
  inboundCredentialSecretKey,
  type OAuthAccessTokenManager,
  type OAuthTokenSet,
  type RawInboundMessage,
  registerMailAccountWakeListener,
} from "../index.ts";
import {
  mailAdmin,
  mailbox,
  mailStackForSuite,
  OAUTH_PROVIDER_KEY,
  oauthFlow,
  rawMsg,
  syncedMailbox,
} from "./mail-stage.ts";

type TokenUse = { readonly accountId: string; readonly token: string | undefined };
type RefreshCall = {
  readonly accountId: string;
  readonly refreshToken: string;
  readonly signal: AbortSignal | undefined;
};

const T0 = Temporal.Instant.from("2030-01-01T00:00:00Z");

let clock: Temporal.Instant;
let mintedTokens: number;
let refreshes: TokenUse[];
let fetches: TokenUse[];
let watches: TokenUse[];
let inbox: RawInboundMessage[];
let refresh: (call: RefreshCall) => Promise<OAuthTokenSet>;
let exchange: () => Promise<OAuthTokenSet>;
let fetchError: Error | undefined;
let beforeStore: ((accountId: string) => Promise<void>) | undefined;
let tokens: OAuthAccessTokenManager;

/** A set with the next access token ("access-1", "access-2", …), valid for an hour. */
function mintTokens(refreshToken?: string): OAuthTokenSet {
  mintedTokens += 1;
  return {
    accessToken: `access-${mintedTokens}`,
    expiresAt: clock.add({ hours: 1 }).toString(),
    ...(refreshToken && { refreshToken }),
    scopesGranted: ["mail.read"],
  };
}

describe("on the shared stack", () => {
  const mail = mailStackForSuite({
    oauthProvider: {
      fetch: async (_ctx, { id }, _cursor, { accessToken }) => {
        fetches.push({ accountId: id, token: accessToken });
        if (fetchError) throw fetchError;
        return { messages: inbox, nextCursor: { offset: 0 }, hasMore: false };
      },
      watch: async (_ctx, { id }, _handlers, opts) => {
        watches.push({ accountId: id, token: opts?.accessToken });
        return async () => {};
      },
      oauth: oauthFlow({
        exchangeCode: async (_ctx, { code }) => ({ ...(await exchange()), accountAddress: code }),
        refreshAccessToken: async (_ctx, { id }, refreshToken, opts) => {
          refreshes.push({ accountId: id, token: refreshToken });
          return refresh({ accountId: id, refreshToken, signal: opts?.signal });
        },
      }),
    },
    // The routes are mounted before the database exists, so they reach the manager of the test.
    oauthTokens: {
      getAccessToken: (account, plugin) => tokens.getAccessToken(account, plugin),
      storeRefreshToken: async (account, refreshToken) => {
        await beforeStore?.(account.id);
        await tokens.storeRefreshToken(account, refreshToken);
      },
      primeFromExchange: (account, exchanged) => tokens.primeFromExchange(account, exchanged),
      invalidate: (accountId) => tokens.invalidate(accountId),
    },
  });

  const newManager = (refreshTimeoutMs?: number) =>
    createOAuthAccessTokenManager({
      db: mail.stack.db,
      secrets: mail.secrets(),
      now: () => clock,
      ...(refreshTimeoutMs && { refreshTimeoutMs }),
    });

  beforeEach(() => {
    clock = T0;
    mintedTokens = 0;
    refreshes = [];
    fetches = [];
    watches = [];
    inbox = [];
    refresh = async () => mintTokens();
    exchange = async () => mintTokens("rt-from-exchange");
    fetchError = undefined;
    beforeStore = undefined;
    tokens = newManager();
  });

  // Every poll covers the mailboxes of all tenants, so what a mailbox used is read by its id.
  const usedBy = (accountId: string, uses: readonly TokenUse[]) =>
    uses.filter((use) => use.accountId === accountId).map(({ token }) => token);

  async function oauthMailbox(refreshToken: string) {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin, {
      provider: OAUTH_PROVIDER_KEY,
      authMethod: "oauth",
    });
    await mail.storeCredential(admin, accountId, refreshToken);
    return { admin, accountId };
  }

  const storedToken = async ({ tenantId }: SessionUser, accountId: string) =>
    (await mail.secrets().get(tenantId, inboundCredentialSecretKey(accountId)))?.reveal();

  // Shared, because a personal mailbox syncs only while its owner is a member of the tenant.
  const connectShared = (admin: SessionUser) =>
    mail.connectViaOauth(admin, "inbox@acme.test", { scope: "shared" });

  const supervisor = (manager = tokens) => mail.supervisor({ oauthTokens: manager });

  test("one refresh serves every poll until shortly before the token expires", async () => {
    const { accountId } = await oauthMailbox("rt-initial");
    const { pollOnce } = supervisor();

    await pollOnce();
    clock = T0.add({ minutes: 10 });
    await pollOnce();

    expect(usedBy(accountId, refreshes)).toStrictEqual(["rt-initial"]);
    const [first, reused] = usedBy(accountId, fetches);
    expect(first).toMatch(/^access-/);
    expect(reused).toBe(first);

    clock = T0.add({ minutes: 59 });
    await pollOnce();
    expect(usedBy(accountId, refreshes)).toStrictEqual(["rt-initial", "rt-initial"]);
    const [, , renewed] = usedBy(accountId, fetches);
    expect(renewed).toMatch(/^access-/);
    expect(renewed).not.toBe(first);
  });

  test("a live watch starts with the access token", async () => {
    const { accountId } = await oauthMailbox("rt-watch");

    await supervisor().start();

    await waitFor(() => {
      expect(usedBy(accountId, watches)).toStrictEqual([expect.stringMatching(/^access-/)]);
    });
  });

  test("a rotated refresh token is stored encrypted and used by the next refresh", async () => {
    const { admin, accountId } = await oauthMailbox("rt-before-rotation");
    refresh = async () => mintTokens("rt-after-rotation-SECRET");
    const { pollOnce } = supervisor();

    await pollOnce();
    expect(await storedToken(admin, accountId)).toBe("rt-after-rotation-SECRET");
    const rows = await selectMany(mail.stack.db, tenantSecretsTable, {
      tenantId: admin.tenantId,
      key: inboundCredentialSecretKey(accountId),
    });
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("rt-after-rotation-SECRET");

    clock = T0.add({ hours: 2 });
    await pollOnce();
    expect(usedBy(accountId, refreshes)).toStrictEqual([
      "rt-before-rotation",
      "rt-after-rotation-SECRET",
    ]);
  });

  describe("at the same time", () => {
    /** Resolves once `count` callers have asked for the tokens of `accountId`. */
    function callersOf(accountId: string, count: number) {
      const { promise: allArrived, resolve } = Promise.withResolvers<void>();
      let arrived = 0;
      const arrive = (id: string) => {
        if (id === accountId) arrived += 1;
        if (arrived === count) resolve();
      };
      const announced = (manager: OAuthAccessTokenManager): OAuthAccessTokenManager => ({
        ...manager,
        getAccessToken: (account, plugin) => {
          arrive(account.id);
          return manager.getAccessToken(account, plugin);
        },
        storeRefreshToken: (account, refreshToken) => {
          arrive(account.id);
          return manager.storeRefreshToken(account, refreshToken);
        },
      });
      return { allArrived, announced };
    }

    test("two supervisors on one token manager share a single refresh", async () => {
      const { accountId } = await oauthMailbox("rt-single-flight");
      const { allArrived, announced } = callersOf(accountId, 2);
      refresh = async (call) => {
        if (call.accountId === accountId) await allArrived;
        return mintTokens();
      };
      // One supervisor would join its own poll; two poll independently.
      const manager = announced(newManager());

      await Promise.all([supervisor(manager).pollOnce(), supervisor(manager).pollOnce()]);

      expect(usedBy(accountId, refreshes)).toStrictEqual(["rt-single-flight"]);
      const [first, second, ...more] = usedBy(accountId, fetches);
      expect(first).toMatch(/^access-/);
      expect(second).toBe(first);
      expect(more).toStrictEqual([]);
    });

    test("two workers and a new sign-in take turns, and no stored token is lost", async () => {
      const { admin, accountId } = await oauthMailbox("rt-seed");
      const { allArrived, announced } = callersOf(accountId, 3);
      let active = 0;
      let mostActive = 0;
      refresh = async (call) => {
        if (call.accountId !== accountId) return mintTokens();
        active += 1;
        mostActive = Math.max(mostActive, active);
        await allArrived;
        // Round trips in which a second refresh would get in, if nothing held it back.
        for (let roundTrip = 0; roundTrip < 5; roundTrip++) await mail.accountRow(accountId);
        active -= 1;
        return mintTokens(`${call.refreshToken}+r`);
      };

      await Promise.all([
        supervisor(announced(newManager())).pollOnce(),
        supervisor(announced(newManager())).pollOnce(),
        announced(newManager()).storeRefreshToken(
          { id: accountId, tenantId: admin.tenantId },
          "rt-reconnected",
        ),
      ]);

      expect(mostActive).toBe(1);
      const redeemed = usedBy(accountId, refreshes);
      expect(redeemed).toHaveLength(2);
      expect(await storedToken(admin, accountId)).toBeOneOf([
        `${redeemed.at(-1)}+r`,
        "rt-reconnected",
      ]);
    });

    test("a secret written on a transaction rolls back with it", async () => {
      const { admin, accountId } = await oauthMailbox("rt-committed");
      const key = inboundCredentialSecretKey(accountId);

      await expect(
        transaction(mail.stack.db, async (tx) => {
          const secrets = mail.secrets().withRunner(tx);
          await secrets.set(admin.tenantId, key, "rt-rolled-back");
          expect((await secrets.get(admin.tenantId, key))?.reveal()).toBe("rt-rolled-back");
          throw new Error("abort lock transaction");
        }),
      ).rejects.toThrow("abort lock transaction");

      expect(await storedToken(admin, accountId)).toBe("rt-committed");
    });
  });

  describe("when the refresh fails", () => {
    test("a revoked grant stops the mailbox, and later polls skip it", async () => {
      const { accountId } = await oauthMailbox("rt-revoked");
      refresh = async () => {
        throw new InboundAuthError("invalid_grant");
      };
      const { pollOnce } = supervisor();

      await pollOnce();
      expect((await mail.accountRow(accountId))["status"]).toBe("auth_error");
      await pollOnce();

      expect(usedBy(accountId, refreshes)).toStrictEqual(["rt-revoked"]);
      expect(usedBy(accountId, fetches)).toStrictEqual([]);
    });

    test.each([
      ["a network error", async () => Promise.reject(new Error("connect ECONNRESET"))],
      [
        "a provider that hangs until it is aborted",
        ({ signal }: RefreshCall) =>
          new Promise<never>((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      ],
    ])("%s keeps mailbox and secret, and the next poll retries", async (_failure, failing) => {
      const { admin, accountId } = await oauthMailbox("rt-flaky");
      refresh = failing;
      const { pollOnce } = supervisor(newManager(50));

      await pollOnce();
      expect(usedBy(accountId, refreshes)).toStrictEqual(["rt-flaky"]);
      expect(usedBy(accountId, fetches)).toStrictEqual([]);
      expect((await mail.accountRow(accountId))["status"]).toBe("active");
      expect(await storedToken(admin, accountId)).toBe("rt-flaky");

      refresh = async () => mintTokens();
      await pollOnce();
      expect(usedBy(accountId, fetches)).toStrictEqual([expect.stringMatching(/^access-/)]);
    });

    test("no token or provider message reaches the supervisor log", async () => {
      const { accountId } = await oauthMailbox("rt-log-hygiene");
      const lines: string[] = [];
      const { pollOnce } = mail.supervisor({
        oauthTokens: tokens,
        log: (line) => lines.push(line),
      });
      refresh = async () => {
        throw new Error("refresh failed: refresh_token=LEAK-REFRESH-TOKEN");
      };
      await pollOnce();
      const linesOfRefresh = lines.length;
      refresh = async () => mintTokens();
      fetchError = new Error("fetch failed: Bearer LEAK-ACCESS-TOKEN");
      await pollOnce();

      expect(linesOfRefresh).toBeGreaterThan(0);
      expect(lines.length).toBeGreaterThan(linesOfRefresh);
      expect(usedBy(accountId, fetches)).toHaveLength(1);
      expect(lines.join("\n")).not.toMatch(/LEAK-|rt-log-hygiene|access-\d/);
    });
  });

  describe("after the connect callback", () => {
    test("the first poll uses the token of the exchange", async () => {
      const admin = mailAdmin();
      const callback = await connectShared(admin);
      expect(callback.status).toBe(200);
      const { accountId } = await callback.json();

      await supervisor().pollOnce();

      expect(usedBy(accountId, refreshes)).toStrictEqual([]);
      expect(usedBy(accountId, fetches)).toStrictEqual(["access-1"]);
      expect(await storedToken(admin, accountId)).toBe("rt-from-exchange");
    });

    test("a failed exchange answers without the provider's message", async () => {
      exchange = async () => {
        throw new Error("endpoint said: access_token=LEAK-EXCHANGE-TOKEN");
      };

      const callback = await connectShared(mailAdmin());

      expect(callback.status).toBe(502);
      const answer = await callback.text();
      expect(answer).toContain("token_exchange_failed");
      expect(answer).not.toContain("LEAK-EXCHANGE-TOKEN");
    });

    test("mail arrives without a poll once the token is stored, not before", async () => {
      inbox = [rawMsg({ providerMessageId: "oauth-first-1", text: "first mail" })];
      const running = supervisor();
      await running.start();
      const woken: string[] = [];
      const unregister = registerMailAccountWakeListener((_tenantId, id) => woken.push(id));
      const fetchedBeforeToken: number[] = [];
      // Runs inside the callback, after the account commit and before the token is written.
      beforeStore = async (accountId) => {
        await waitFor(async () => {
          await mail.stack.eventDispatcher?.runOnce();
          expect(woken).toContain(accountId);
        });
        await running.syncAccountNow(accountId);
        fetchedBeforeToken.push(usedBy(accountId, fetches).length);
      };

      const callback = await connectShared(mailAdmin());
      unregister();

      expect(callback.status).toBe(200);
      expect(fetchedBeforeToken).toEqual([0]);
      const { accountId } = await callback.json();
      await waitFor(async () => {
        await mail.stack.eventDispatcher?.runOnce();
        expect(await mail.mailboxOf(accountId)).toMatchObject({ messages: ["oauth-first-1"] });
      });
      expect(usedBy(accountId, fetches).length).toBeGreaterThan(0);
    });
  });
});

// Production runs as the application role under row-level security. The supervisor polls outside
// any request, so it sees a credential only when it opens the account's tenant scope. The `db` of
// the shared stack sees every tenant and cannot show this; the secrets here live in a database
// whose connection has no scope of its own.
describe("under row-level security", () => {
  const accessTokens: (string | undefined)[] = [];
  const mail = mailStackForSuite({
    withoutSecrets: true,
    oauthProvider: {
      fetch: async (_ctx, _account, _cursor, { accessToken }) => {
        accessTokens.push(accessToken);
        return { messages: [], nextCursor: { offset: 0 }, hasMore: false };
      },
      oauth: oauthFlow({
        refreshAccessToken: async () => ({
          accessToken: "access-rls",
          expiresAt: "2100-01-01T00:00:00Z",
          refreshToken: "rotated-refresh-token",
          scopesGranted: ["mail.read"],
        }),
      }),
    },
  });
  let secretsDb: TestDb;
  let secrets: ReturnType<typeof createSecretsContext>;

  beforeAll(async () => {
    secretsDb = await createTestDb({ applicationRole: true });
    await unsafePushTables(secretsDb.db, { tenant_secrets: tenantSecretsTable });
    const masterKeyProvider = createTestMasterKeyProvider();
    secrets = createSecretsContext({
      db: secretsDb.db,
      masterKeyProvider,
      registry: mail.stack.registry,
    });
  });
  afterAll(() => secretsDb.cleanup());

  const inTenantScope = <T>({ tenantId }: SessionUser, run: () => Promise<T>) =>
    runInRowLevelSecurityScope(tenantRowLevelSecurityScope(tenantId), run);
  const providerCtx = () => ({ registry: mail.stack.registry, secrets });

  test("a poll reads the credential of the mailbox and imports its mail", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);
    const key = inboundCredentialSecretKey(accountId);
    await inTenantScope(admin, () => secrets.set(admin.tenantId, key, "stored-credential"));
    requireCredentialSecretOnFetch(accountId, key);
    await mail.seed(accountId, "rls-uid-1");

    await mail.supervisor({ providerCtx: providerCtx() }).pollOnce();

    expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox("rls-uid-1"));
  });

  test("a rotated refresh token is written back into the tenant scope", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin, {
      provider: OAUTH_PROVIDER_KEY,
      authMethod: "oauth",
    });
    const key = inboundCredentialSecretKey(accountId);
    await inTenantScope(admin, () => secrets.set(admin.tenantId, key, "initial-refresh-token"));

    // Wired like the supervisor's default manager, but on the application-role database.
    const oauthTokens = createOAuthAccessTokenManager({
      db: systemScopedRunner(secretsDb.db, "test refresh runs outside a request"),
      secrets: tenantScopedSecrets(secrets),
    });
    await mail.supervisor({ providerCtx: providerCtx(), oauthTokens }).pollOnce();

    expect(accessTokens).toStrictEqual(["access-rls"]);
    const stored = await inTenantScope(admin, () => secrets.get(admin.tenantId, key));
    expect(stored?.reveal()).toBe("rotated-refresh-token");
    expect(await mail.mailboxOf(accountId)).toEqual(mailbox({ cursors: 1 }));
  });
});
