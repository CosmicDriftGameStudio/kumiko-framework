import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { type DbRunner, transaction } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { ConflictError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetBlindIndexKeyForTests,
  setupTestStackForSuite,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { postAnonymously } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { UserHandlers } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import { AuthExternalIdentityHandlers } from "../constants.ts";
import { adoptIdentity, signInWithIdentity } from "../core.ts";
import { verifyProviderCredential } from "../credential.ts";
import { invalidIdentityToken } from "../errors.ts";
import { createAuthExternalIdentityFeature } from "../feature.ts";
import { lockIdentitiesOfUser } from "../identities.ts";
import {
  type NewAccountDetails,
  resolveExternalIdentityOptions,
  type SignedInDetails,
} from "../options.ts";
import { deleteIdentitiesOfUser, identitiesOfUsers, isIdentityOfUser } from "../server-queries.ts";
import { externalIdentityAccountClaimCleanup, forgetIdentitiesOfUser } from "../user-data.ts";
import {
  createGuestId,
  freshUser,
  readIdentityRows,
  readUserIds,
  requestGuest,
  systemDbOf,
  userIdOf,
} from "./identity-stack.ts";
import { AUDIENCE, createTestProvider, HASHED_NONCE, NONCE } from "./test-provider.ts";

const TENANT = testTenantId(1);
const TRUSTED_DOMAIN = "@guest.game.invalid";
const provider = await createTestProvider();
const startDataSchema = z.object({ coins: z.number().int() });

type StartData = z.infer<typeof startDataSchema>;

let created: (NewAccountDetails<StartData> & { userId: string })[] = [];
let refuseNewAccounts = false;
let otherSignInMethod: boolean | undefined;
let signedIn: SignedInDetails[] = [];
let failSignedIn = false;
const existingUsers = new Map<string, string>();

const options = {
  newAccountTenantId: TENANT,
  newAccountRoles: ["User"],
  guests: true,
  apple: {
    audiences: [AUDIENCE],
    keys: provider.keys,
    revocation: { off: "these tests do not remove accounts" },
  },
  google: { audiences: [AUDIENCE], keys: provider.keys, nonce: "when-sent" as const },
  newAccount: {
    startDataSchema,
    displayName: (_ctx: unknown, account: NewAccountDetails<StartData>) =>
      account.claims?.name ?? "Player",
    onCreated: (_ctx: unknown, account: NewAccountDetails<StartData> & { userId: string }) => {
      if (refuseNewAccounts) {
        return writeFailure(new ConflictError({ message: "no save slot" }));
      }
      created.push(account);
      return undefined;
    },
  },
  onSignedIn: (_ctx: unknown, details: SignedInDetails) => {
    if (failSignedIn) throw new Error("device credential store is down");
    signedIn.push(details);
    return { isNewAccount: details.isNewAccount, token: "from-the-app" };
  },
  findExistingUser: async (_ctx: unknown, identity: { subject: string }) => {
    const userId = existingUsers.get(identity.subject);
    return userId === undefined ? undefined : { userId };
  },
  isTrustedUnverifiedEmail: (email: string) => email.endsWith(TRUSTED_DOMAIN),
  hasOtherSignInMethod: async () => otherSignInMethod ?? false,
};

const knownOnly = resolveExternalIdentityOptions({
  ...options,
  findExistingUser: undefined,
  knownAccountsOnly: true,
});

const userInput = z.object({ userId: z.string() });
const identityInput = z.object({
  userId: z.string(),
  provider: z.enum(["apple", "google"]),
  subject: z.string(),
});

// What a game writes itself: an own input format on the exchange route, and server-side helpers.
const gameFeature = defineFeature("game", (r) => {
  r.systemScope();
  r.writeHandler(
    defineWriteHandler({
      name: "sign-in-known",
      systemScope: true,
      schema: z.object({ googleToken: z.string() }),
      access: { roles: ["anonymous"], personalData: "public-intake" },
      rateLimit: { per: "ip+handler", limit: 100, windowSeconds: 60 },
      dispatchOnly: true,
      description: "Signs in a known Google account from the game's own input format.",
      handler: async (event, ctx) => {
        const identity = await verifyProviderCredential(
          knownOnly,
          { provider: "google", identityToken: event.payload.googleToken },
          ctx.obs.log,
        );
        if (!identity) return invalidIdentityToken();
        return signInWithIdentity(ctx, knownOnly, { identity });
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "adopt",
      systemScope: true,
      schema: identityInput,
      access: { roles: ["SystemAdmin"] },
      description: "Maps a subject from the game's old table to its user.",
      handler: async (event, ctx) => adoptIdentity(ctx, event.payload),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "inspect",
      systemScope: true,
      schema: userInput.extend({ provider: z.enum(["apple", "google"]), subject: z.string() }),
      access: { roles: ["SystemAdmin"] },
      description: "Reads the identities of one user.",
      handler: async (event, ctx) => {
        const { userId, provider: name, subject } = event.payload;
        const { tenantId } = event.user;
        return {
          isSuccess: true,
          data: {
            rows: await identitiesOfUsers(ctx, { tenantId, userIds: [userId] }),
            owns: await isIdentityOfUser(ctx, { tenantId, userId, provider: name, subject }),
          },
        };
      },
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "erase",
      systemScope: true,
      schema: userInput,
      access: { roles: ["SystemAdmin"] },
      agent: { expose: false, risk: "high" },
      description: "Removes every identity of a user the game is deleting.",
      handler: async (event, ctx) =>
        deleteIdentitiesOfUser(ctx, {
          tenantId: event.user.tenantId,
          userId: event.payload.userId,
        }),
    }),
  );
});

const stack = setupTestStackForSuite(() => ({
  features: [
    ...identityFeatures(),
    createAuthEmailPasswordFeature(),
    createAuthExternalIdentityFeature(options),
    gameFeature,
  ],
  anonymousAccess: { defaultTenantId: TENANT },
  authConfig: {
    membershipQuery: "tenant:query:memberships",
    loginHandler: AuthHandlers.login,
    sessionExchangeHandlers: {
      apple: AuthExternalIdentityHandlers.signIn,
      google: AuthExternalIdentityHandlers.signIn,
      known: "game:write:sign-in-known",
    },
  },
}));
subjectKeysForEachTest();

beforeAll(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterAll(() => resetBlindIndexKeyForTests());
beforeEach(() => {
  created = [];
  refuseNewAccounts = false;
  otherSignInMethod = undefined;
  signedIn = [];
  failSignedIn = false;
  existingUsers.clear();
});

const admin = createTestUser({ roles: ["SystemAdmin"], tenantId: TENANT });
const outsider = createTestUser({ roles: ["SystemAdmin"], tenantId: testTenantId(2) });

const token = (subject: string, claims: Record<string, string> = {}) =>
  provider.token("google", { claims: { sub: subject, ...claims } });

async function signIn(subject: string, extra: object = {}, claims: Record<string, string> = {}) {
  return postAnonymously(stack, "/api/auth/session-exchange", {
    method: "google",
    payload: { provider: "google", identityToken: await token(subject, claims), ...extra },
  });
}

const identityRows = () => readIdentityRows(stack);
const userIds = () => readUserIds(stack);

describe("new accounts", () => {
  test("the app names the account and gets user, claims and start data", async () => {
    const userId = await userIdOf(
      await signIn(randomUUID(), { startData: { coins: 5 } }, { name: "Ada" }),
    );

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ userId, provider: "google", startData: { coins: 5 } });
    const user = await systemDbOf(stack).global(userTable).fetchOne<{ id: string }>({ id: userId });
    expect(user).toBeDefined();
  });

  test("a guest gets the same hook", async () => {
    expect((await requestGuest(stack, { startData: { coins: 2 } })).status).toBe(200);
    expect(created[0]).toMatchObject({ provider: "guest", startData: { coins: 2 } });
  });

  test("start data the schema refuses creates nothing", async () => {
    const before = await userIds();
    expect((await signIn(randomUUID(), { startData: { coins: "many" } })).status).toBe(400);
    expect((await requestGuest(stack, { startData: { coins: 1.5 } })).status).toBe(400);
    expect(await userIds()).toEqual(before);
  });

  test("a failing hook leaves neither account nor identity", async () => {
    refuseNewAccounts = true;
    const users = await userIds();
    const identities = await identityRows();

    expect((await signIn(randomUUID())).status).toBe(409);
    expect((await requestGuest(stack)).status).toBe(409);

    expect(await userIds()).toEqual(users);
    expect(await identityRows()).toEqual(identities);
  });
});

describe("own handler on the core", () => {
  const signInKnown = async (subject: string) =>
    postAnonymously(stack, "/api/auth/session-exchange", {
      method: "known",
      payload: { googleToken: await token(subject) },
    });

  test("known accounts only: an unknown subject gets its own reason and no account", async () => {
    const before = await userIds();
    const response = await signInKnown(randomUUID());
    expect(await response.text()).toContain("unknown_identity");
    expect(await userIds()).toEqual(before);
  });

  test("a linked subject signs in through the own input format", async () => {
    const subject = randomUUID();
    const userId = await userIdOf(await signIn(subject));
    expect(await userIdOf(await signInKnown(subject))).toBe(userId);
  });
});

describe("existing accounts", () => {
  test("findExistingUser maps the subject instead of creating an account", async () => {
    const userId = await createGuestId(stack);
    const subject = randomUUID();
    existingUsers.set(subject, userId);
    const before = await userIds();

    expect(await userIdOf(await signIn(subject))).toBe(userId);

    expect(await userIds()).toEqual(before);
    expect((await identityRows()).filter((row) => row.userId === userId)).toHaveLength(1);
  });

  test("findExistingUser naming a missing user leaves no mapping behind", async () => {
    const subject = randomUUID();
    existingUsers.set(subject, randomUUID());
    const before = await identityRows();

    expect((await signIn(subject)).status).not.toBe(200);
    expect(await identityRows()).toEqual(before);
  });

  test("adopt is idempotent and refuses a subject of another user", async () => {
    const userId = await createGuestId(stack);
    const input = { userId, provider: "google", subject: randomUUID() };

    expect(await stack.http.writeOk("game:write:adopt", input, admin)).toMatchObject({
      created: true,
    });
    expect(await stack.http.writeOk("game:write:adopt", input, admin)).toMatchObject({
      created: false,
    });
    const taken = await stack.http.writeErr(
      "game:write:adopt",
      { ...input, userId: await createGuestId(stack) },
      admin,
    );
    expect(JSON.stringify(taken)).toContain("identity_taken");
    const missing = await stack.http.writeErr(
      "game:write:adopt",
      { ...input, userId: randomUUID(), subject: randomUUID() },
      admin,
    );
    expect(JSON.stringify(missing)).toContain("user_not_found");
    expect(await userIdOf(await signIn(input.subject))).toBe(userId);
  });
});

describe("nonce and provider proof", () => {
  test('google "when-sent" accepts a token nonce the app cannot know', async () => {
    const response = await signIn(randomUUID(), {}, { nonce: HASHED_NONCE });
    expect(response.status).toBe(200);
  });
});

describe("onSignedIn", () => {
  test("its value is answered as appData and cannot replace token or user", async () => {
    const subject = randomUUID();
    const first = (await (await signIn(subject)).json()) as {
      token: string;
      user: { id: string };
      appData: unknown;
    };
    const second = (await (await signIn(subject)).json()) as { appData: unknown };

    expect(first.appData).toEqual({ isNewAccount: true, token: "from-the-app" });
    expect(first.token).not.toBe("from-the-app");
    expect(second.appData).toEqual({ isNewAccount: false, token: "from-the-app" });
    expect(signedIn[0]).toEqual({ userId: first.user.id, provider: "google", isNewAccount: true });
  });

  test("a throwing hook yields no session and no account", async () => {
    failSignedIn = true;
    const users = await userIds();
    const identities = await identityRows();

    const response = await signIn(randomUUID());

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('"token"');
    expect(await userIds()).toEqual(users);
    expect(await identityRows()).toEqual(identities);
  });
});

describe("freshness of a provider session", () => {
  async function guestLinkedSubject() {
    const subject = randomUUID();
    existingUsers.set(subject, await createGuestId(stack));
    return subject;
  }
  async function attempt(subject: string, nonce: boolean) {
    const response = await signIn(
      subject,
      nonce ? { nonce: NONCE } : {},
      nonce ? { nonce: HASHED_NONCE } : {},
    );
    expect(response.status).toBe(200);
    const session = ((await response.json()) as { token: string }).token;
    const write = async (type: string, payload: object) =>
      (
        await stack.http.raw(
          "POST",
          "/api/write",
          { type, payload },
          { Authorization: `Bearer ${session}` },
        )
      ).text();
    const [row] = (await identityRows()).slice(-1);
    return {
      link: await write(AuthExternalIdentityHandlers.link, {
        provider: "google",
        identityToken: await token(randomUUID()),
      }),
      unlink: await write(AuthExternalIdentityHandlers.unlink, { id: String(row?.id) }),
    };
  }

  test("a token bound to the app's nonce makes the session fresh", async () => {
    otherSignInMethod = true;
    const { link, unlink } = await attempt(await guestLinkedSubject(), true);
    expect(link).toContain('"isSuccess":true');
    expect(unlink).toContain('"isSuccess":true');
  });

  test("a sign-in without a checked nonce is not fresh", async () => {
    otherSignInMethod = true;
    const { link, unlink } = await attempt(await guestLinkedSubject(), false);
    expect(link).toContain("fresh_sign_in_required");
    expect(unlink).toContain("fresh_sign_in_required");
  });
});

describe("link and unlink rules", () => {
  async function createUser(email: string): Promise<string> {
    const { id } = await stack.http.writeOk<{ id: string }>(
      UserHandlers.create,
      { email, displayName: "Unconfirmed" },
      admin,
    );
    return id;
  }
  const linkPayload = async () => ({
    provider: "google",
    identityToken: await token(randomUUID()),
  });

  test("a trusted unconfirmed address may link, any other may not", async () => {
    const trusted = await createUser(`${randomUUID()}${TRUSTED_DOMAIN}`);
    await stack.http.writeOk(
      AuthExternalIdentityHandlers.link,
      await linkPayload(),
      freshUser(TENANT, trusted),
    );

    const stranger = await createUser(`${randomUUID()}@example.com`);
    const error = await stack.http.writeErr(
      AuthExternalIdentityHandlers.link,
      await linkPayload(),
      freshUser(TENANT, stranger),
    );
    expect(JSON.stringify(error)).toContain("email_not_verified");
  });

  test("the app decides whether the last identity may go", async () => {
    const userId = await createGuestId(stack);
    const { id } = await stack.http.writeOk<{ id: string }>(
      AuthExternalIdentityHandlers.link,
      await linkPayload(),
      freshUser(TENANT, userId),
    );

    // The guest has a password, but the app says nobody knows it.
    otherSignInMethod = false;
    const refused = await stack.http.writeErr(
      AuthExternalIdentityHandlers.unlink,
      { id },
      freshUser(TENANT, userId),
    );
    expect(JSON.stringify(refused)).toContain("last_sign_in_method");

    otherSignInMethod = true;
    await stack.http.writeOk(
      AuthExternalIdentityHandlers.unlink,
      { id },
      freshUser(TENANT, userId),
    );
  });
});

describe("server helpers", () => {
  test("answer and erase only for members of the given tenant", async () => {
    const subject = randomUUID();
    const userId = await userIdOf(await signIn(subject));
    const inspect = (caller: typeof admin) =>
      stack.http.writeOk<{ rows: { subject: string }[]; owns: boolean }>(
        "game:write:inspect",
        { userId, provider: "google", subject },
        caller,
      );

    const own = await inspect(admin);
    expect(own.rows.map((row) => row.subject)).toEqual([subject]);
    expect(own.owns).toBe(true);
    expect(await inspect(outsider)).toEqual({ rows: [], owns: false });

    await stack.http.writeErr("game:write:erase", { userId }, outsider);
    expect(await stack.http.writeOk("game:write:erase", { userId }, admin)).toEqual({ deleted: 1 });
    expect((await identityRows()).some((row) => row.userId === userId)).toBe(false);
  });
});

describe("removing a user's identities", () => {
  const systemDbIn = (runner: DbRunner) =>
    createTenantDb({
      db: runner,
      tenantId: SYSTEM_TENANT_ID,
      mode: "system",
      reason: "test holds and takes the identity lock of one user",
    });

  test.each<[string, (runner: DbRunner, userId: string) => Promise<number>]>([
    ["an e-mail claim", externalIdentityAccountClaimCleanup.removeFactorsOfUser],
    ["an erasure", (runner, userId) => forgetIdentitiesOfUser(systemDbIn(runner), userId)],
  ])("by %s waits for a sign-in or link of that user", async (_case, remove) => {
    const userId = randomUUID();
    const lock = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    const holder = transaction(stack.db, async (tx) => {
      await lockIdentitiesOfUser(systemDbIn(tx), userId);
      held.resolve();
      await lock.promise;
    });
    await held.promise;

    const removal = transaction(stack.db, (tx) => remove(tx, userId));
    expect(await Promise.race([removal, Bun.sleep(300).then(() => "waiting")])).toBe("waiting");

    lock.resolve();
    await holder;
    expect(await removal).toBe(0);
  });
});
