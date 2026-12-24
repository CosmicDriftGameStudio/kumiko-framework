// Losing access must end what is already open. Every revocation goes through a real handler, never
// a hand-crafted event: that pins the event names the access-invalidation consumer listens for to
// the features that write them.

import { beforeAll, describe, expect, test } from "bun:test";
import {
  resolveTokenVerifier,
  revokeAllUserCredentials,
} from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import type { AuthRoutesConfig } from "@cosmicdrift/kumiko-framework/api";
import { createInMemoryLoginRateLimiter, generateToken } from "@cosmicdrift/kumiko-framework/api";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import {
  createLateBoundHolder,
  expectSuccess,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { AuthHandlers } from "../auth-email-password/web/constants.ts";
import { mfaStackForSuite, PASSWORD } from "../auth-mfa/__tests__/mfa-stage.ts";
import { createPersonalAccessTokensFeature } from "../personal-access-tokens/feature.ts";
import { revokeAllPatTokensForUser } from "../personal-access-tokens/revoke-for-user.ts";
import { PatHandlers } from "../personal-access-tokens/web/constants.ts";
import { makeSessionHelpers, OTHER_TENANT, TENANT } from "../sessions/__tests__/test-helpers.ts";
import { SessionHandlers } from "../sessions/constants.ts";
import { userSessionTable } from "../sessions/schema/user-session.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound, withMintedSession } from "../sessions/testing.ts";
import { TenantHandlers } from "../tenant/web/constants.ts";
import { UserHandlers, UserQueries } from "../user/index.ts";

const PROBE_STREAM = "stream-probe:stream:probe:tail";

const gates = new Map<string, PromiseWithResolvers<void>>();
const streamProbeFeature = defineFeature("stream-probe", (r) => {
  r.streamHandler({
    name: "probe:tail",
    schema: z.object({ gateId: z.string().min(1) }),
    handler: async function* ({ payload }) {
      yield { phase: "open" as const };
      const gate = gates.get(payload.gateId);
      if (!gate) throw new Error(`missing gate ${payload.gateId}`);
      await gate.promise;
      yield { phase: "survived" as const };
    },
    access: { roles: ["User"] },
  });
});

const callbacks = createLateBoundHolder<SessionCallbacks>("session-callbacks");
const sessionCallbacks = sessionCallbacksFromLateBound(callbacks).asAuthConfig();
const verifyToken: AuthRoutesConfig["tokenVerifier"] = (raw) => {
  const effectiveFeatures = () => new Set(["personal-access-tokens"]);
  const { db, registry } = stack;
  return resolveTokenVerifier({ db, redis: stack.redis.redis, effectiveFeatures, registry }, raw);
};
const { stack } = mfaStackForSuite({
  features: () => [
    createPersonalAccessTokensFeature({
      scopes: { probe: { label: "Probe stream", read: [PROBE_STREAM] } },
    }),
    streamProbeFeature,
  ],
  authConfig: {
    ...sessionCallbacks,
    tokenVerifier: verifyToken,
    patRateLimiter: createInMemoryLoginRateLimiter(100, 60_000),
  },
});
beforeAll(() => callbacks.set(createSessionCallbacks({ db: stack.db })));
const http = makeSessionHelpers(stack, TENANT, sessionCallbacks.sessionCreator);

type User = { readonly userId: string; readonly email: string };
type Session = Awaited<ReturnType<typeof signIn>>;

let users = 0;
async function newUser(): Promise<User> {
  users += 1;
  const email = `revoked-${users}@example.com`;
  return { ...(await http.seedUser(email, PASSWORD)), email };
}

const signIn = ({ email }: User) => http.login(email, PASSWORD);

async function writeAs<T>({ token }: Session, type: string, payload: object): Promise<T> {
  const response = await http.authedPost("/api/write", token, { type, payload });
  expect(response.status).toBe(200);
  return (await response.json()).data;
}

const operator = (tenantId = TENANT) =>
  withMintedSession((user, meta) => callbacks.get().sessionCreator(user, meta), {
    ...TestUsers.systemAdmin,
    tenantId,
  });
const writeAsOperator = async (type: string, payload: object, tenantId = TENANT) =>
  stack.http.writeOk(type, payload, await operator(tenantId));

const revokeOwnSession = (session: Session) =>
  writeAs(session, SessionHandlers.revoke, { id: session.sid });
const createToken = (session: Session) =>
  writeAs<{ id: string; token: string }>(session, PatHandlers.create, {
    name: "probe-token",
    scopes: ["probe:read"],
  });
const changePassword = (session: Session) =>
  writeAs(session, AuthHandlers.changePassword, {
    oldPassword: PASSWORD,
    newPassword: "new-pw-long-enough",
  });
async function logout({ token }: Session): Promise<void> {
  expect((await http.authedPost("/api/auth/logout", token)).status).toBe(200);
}

// The append's NOTIFY can wake a dispatcher pass before runOnce(), and runOnce() skips a consumer
// that pass is still busy with. Draining first makes the invalidation land before the checks.
async function deliverEvents(): Promise<void> {
  await stack.eventDispatcher?.drain();
  await stack.eventDispatcher?.runOnce();
}

const SESSION_REVOKED = "sessions:event:session-revoked";
const TOKEN_REVOKED = "personal-access-tokens:event:pat-revoked";

type Revocation = {
  readonly by: string;
  readonly act: (user: User) => Promise<unknown>;
  readonly event: string;
  readonly invalidations: number;
  /** Per session of the user, whether it is revoked afterwards. */
  readonly sessionsRevoked: readonly boolean[];
};

describe("which events tell the open streams of a user to end", () => {
  test.each<Revocation>([
    {
      by: "revoking one's own session",
      act: async (user) => revokeOwnSession(await signIn(user)),
      event: SESSION_REVOKED,
      invalidations: 1,
      sessionsRevoked: [true],
    },
    {
      // In-process only: JWT verify strips a forged system token. The event lands in the system
      // tenant, so only its payload leads to the user.
      by: "the system revoking all sessions across tenants",
      act: async (user) => {
        await signIn(user);
        const payload = { userId: user.userId };
        const system = createSystemUser(TENANT);
        expectSuccess(
          await stack.dispatcher.write(SessionHandlers.revokeAllForUser, payload, system),
        );
      },
      event: SESSION_REVOKED,
      invalidations: 1,
      sessionsRevoked: [true],
    },
    {
      by: "a changed tenant role",
      act: ({ userId }) => http.updateMemberRoles(userId, ["Admin"]),
      event: "tenant-membership.updated",
      invalidations: 1,
      sessionsRevoked: [],
    },
    {
      by: "removal from the tenant",
      act: ({ userId }) =>
        writeAsOperator(TenantHandlers.removeMember, { userId, tenantId: TENANT }),
      event: "tenant-membership.deleted",
      invalidations: 1,
      sessionsRevoked: [],
    },
    {
      by: "a new membership, which takes nothing away",
      act: ({ userId }) =>
        writeAsOperator(
          TenantHandlers.addMember,
          { userId, tenantId: OTHER_TENANT, roles: ["User"] },
          OTHER_TENANT,
        ),
      event: "tenant-membership.created",
      invalidations: 0,
      sessionsRevoked: [],
    },
    {
      by: "a changed password",
      act: async (user) => changePassword(await signIn(user)),
      event: SESSION_REVOKED,
      invalidations: 1,
      sessionsRevoked: [true],
    },
    {
      by: "revoking every credential",
      act: async (user) => {
        await signIn(user);
        await revokeAllUserCredentials(stack.registry, stack.db, user.userId, {});
      },
      event: SESSION_REVOKED,
      invalidations: 1,
      sessionsRevoked: [true],
    },
    {
      by: "a changed global role",
      act: async (user) => {
        await signIn(user);
        const id = user.userId;
        const admin = await operator();
        const { version } = await stack.http.queryOk<{ version: number }>(
          UserQueries.detail,
          { id },
          admin,
        );
        const changes = { roles: ["SystemAdmin"] };
        await stack.http.writeOk(UserHandlers.update, { id, version, changes }, admin);
      },
      event: SESSION_REVOKED,
      invalidations: 1,
      sessionsRevoked: [true],
    },
    {
      by: "a logout",
      act: async (user) => logout(await signIn(user)),
      event: SESSION_REVOKED,
      invalidations: 1,
      sessionsRevoked: [true],
    },
    {
      by: "revoking an access token",
      act: async (user) => {
        const session = await signIn(user);
        const { id } = await createToken(session);
        await writeAs(session, PatHandlers.revoke, { id });
      },
      event: TOKEN_REVOKED,
      invalidations: 1,
      sessionsRevoked: [false],
    },
    {
      by: "a changed password with an access token, once for sessions and once for tokens",
      act: async (user) => {
        const session = await signIn(user);
        await createToken(session);
        await changePassword(session);
      },
      event: TOKEN_REVOKED,
      invalidations: 2,
      sessionsRevoked: [true],
    },
  ])("$by", async ({ act, event, invalidations, sessionsRevoked }) => {
    const user = await newUser();
    let invalidated = 0;
    stack.sseBroker.subscribeAccessInvalidation?.(user.userId, () => {
      invalidated += 1;
    });
    const { length: eventsBefore } = await storedEvents(stack.db, {});

    await act(user);
    const written = (await storedEvents(stack.db, {})).slice(eventsBefore);
    expect(written.map(({ type }) => type)).toContain(event);
    await deliverEvents();

    expect(invalidated).toBe(invalidations);
    const sessions = await selectMany(stack.db, userSessionTable, { userId: user.userId });
    expect(sessions.map((session) => session["revokedAt"] !== null)).toEqual([...sessionsRevoked]);
  });
});

const CSRF_TOKEN = generateToken();
const asBrowser = ({ token }: { token: string }) => ({
  Cookie: `kumiko_auth=${token}; kumiko_csrf=${CSRF_TOKEN}`,
});
const asBearer = ({ token }: { token: string }) => ({ Authorization: `Bearer ${token}` });

/** POST /api/stream, with its first chunk delivered and the second one held back. */
async function openStream(credential: Record<string, string>) {
  const gateId = generateToken();
  const gate = Promise.withResolvers<void>();
  gates.set(gateId, gate);
  const fetchWithCredential = (async (url: unknown, init: RequestInit | undefined) =>
    stack.app.request(String(url), {
      ...init,
      headers: { ...init?.headers, ...credential },
    })) as unknown as typeof fetch;
  const chunks = createLiveDispatcher({ fetch: fetchWithCredential, readCsrf: () => CSRF_TOKEN })
    .stream<{ phase: string }>(PROBE_STREAM, { gateId })
    [Symbol.asyncIterator]();
  expect(await chunks.next()).toEqual({ done: false, value: { phase: "open" } });
  // Released before the check: a stream wrongly left open then yields instead of hanging.
  const nextChunk = () => {
    gate.resolve();
    return chunks.next();
  };
  return {
    expectClosed: () => expect(nextChunk()).rejects.toMatchObject({ code: "access_denied" }),
    expectOpen: async () =>
      expect(await nextChunk()).toEqual({ done: false, value: { phase: "survived" } }),
  };
}

/** GET /api/sse; the immediate ping proves that the route registered its broker client. */
async function openLiveEvents({ token }: Session) {
  const headers = { Cookie: `kumiko_auth=${token}` };
  const response = await stack.app.request("/api/sse", { headers });
  expect(response.status).toBe(200);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("SSE response has no body");
  const decoder = new TextDecoder();
  let received = "";
  while (!received.includes("event: ping")) {
    const { value, done } = await reader.read();
    if (done) throw new Error("SSE stream ended before the first ping");
    received += decoder.decode(value, { stream: true });
  }
  return {
    async untilClosed(): Promise<void> {
      while (!(await reader.read()).done);
    },
    cancel: () => reader.cancel(),
  };
}

describe("which open streams end", () => {
  test.each<[string, (user: User, session: Session) => Promise<unknown>]>([
    ["revoking the session", (_user, session) => revokeOwnSession(session)],
    [
      "revoking all sessions of the user",
      ({ userId }) => writeAsOperator(SessionHandlers.revokeAllForUser, { userId }),
    ],
    ["taking the tenant role away", ({ userId }) => http.updateMemberRoles(userId, ["Admin"])],
  ])("%s ends a handler stream and the live events", async (_label, revoke) => {
    const user = await newUser();
    const session = await signIn(user);
    const stream = await openStream(asBrowser(session));
    const liveEvents = await openLiveEvents(session);

    await revoke(user, session);
    await deliverEvents();

    await stream.expectClosed();
    await liveEvents.untilClosed();
  });

  test("a session kept by revoke-all keeps its live events", async () => {
    const user = await newUser();
    const kept = await signIn(user);
    const revoked = await signIn(user);
    const openClients = () => stack.sseBroker.getClientCount(tenantChannel(TENANT));
    const clientsBefore = openClients();
    const keptEvents = await openLiveEvents(kept);
    const revokedEvents = await openLiveEvents(revoked);
    expect(openClients()).toBe(clientsBefore + 2);

    const payload = { userId: user.userId, exceptSessionId: kept.sid };
    await writeAsOperator(SessionHandlers.revokeAllForUser, payload);
    await deliverEvents();

    await revokedEvents.untilClosed();
    expect(openClients()).toBe(clientsBefore + 1);
    await keptEvents.cancel();
  });

  test("a logout ends the stream of that session only", async () => {
    const user = await newUser();
    const leaving = await signIn(user);
    const leavingStream = await openStream(asBearer(leaving));
    const stayingStream = await openStream(asBearer(await signIn(user)));

    await logout(leaving);
    await deliverEvents();

    await leavingStream.expectClosed();
    await stayingStream.expectOpen();
  });

  async function streamsOfTokens() {
    const user = await newUser();
    const session = await signIn(user);
    const token = await createToken(session);
    const otherToken = await createToken(session);
    return {
      user,
      session,
      token,
      sessionStream: await openStream(asBearer(session)),
      tokenStream: await openStream(asBearer(token)),
      otherTokenStream: await openStream(asBearer(otherToken)),
    };
  }

  test("revoking an access token ends the stream of that token only", async () => {
    const { session, token, ...streams } = await streamsOfTokens();

    await writeAs(session, PatHandlers.revoke, { id: token.id });
    await deliverEvents();

    await streams.tokenStream.expectClosed();
    await streams.sessionStream.expectOpen();
    await streams.otherTokenStream.expectOpen();
  });

  test("revoking all access tokens of a user leaves the session's stream open", async () => {
    const { user, ...streams } = await streamsOfTokens();

    expect(await revokeAllPatTokensForUser(stack.registry, stack.db, user.userId)).toBe(2);
    await deliverEvents();

    await streams.tokenStream.expectClosed();
    await streams.otherTokenStream.expectClosed();
    await streams.sessionStream.expectOpen();
  });
});
