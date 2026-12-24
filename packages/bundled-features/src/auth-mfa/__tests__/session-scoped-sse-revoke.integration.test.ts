import { beforeAll, describe, expect, test } from "bun:test";
import { generateToken } from "@cosmicdrift/kumiko-framework/api";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { createLateBoundHolder } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionCallbacks, type SessionCallbacks } from "../../sessions/session-callbacks.ts";
import { sessionCallbacksFromLateBound } from "../../sessions/testing.ts";
import { AuthMfaHandlers } from "../web/constants.ts";
import { confirmationOf, mfaStackForSuite, PASSWORD } from "./mfa-stage.ts";

const TENANT = testTenantId(1);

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
const authConfig = sessionCallbacksFromLateBound(callbacks).asAuthConfig();
const { stack } = mfaStackForSuite({ authConfig, features: () => [streamProbeFeature] });
beforeAll(() => callbacks.set(createSessionCallbacks({ db: stack.db })));
const http = makeSessionHelpers(stack, TENANT, authConfig.sessionCreator);

/** A stream over real HTTP that has delivered its first chunk and waits for `release`. */
async function openStream({ token }: { token: string }) {
  const gateId = generateToken();
  const gate = Promise.withResolvers<void>();
  gates.set(gateId, gate);
  const csrfToken = generateToken();
  const Cookie = `kumiko_auth=${token}; kumiko_csrf=${csrfToken}`;
  const fetchAsBrowser = (async (url: unknown, init: RequestInit | undefined) =>
    stack.app.request(String(url), {
      ...init,
      headers: { ...init?.headers, Cookie },
    })) as unknown as typeof fetch;
  const chunks = createLiveDispatcher({ fetch: fetchAsBrowser, readCsrf: () => csrfToken })
    .stream<{ phase: string }>("stream-probe:stream:probe:tail", { gateId })
    [Symbol.asyncIterator]();
  expect(await chunks.next()).toEqual({ done: false, value: { phase: "open" } });
  return { next: () => chunks.next(), release: gate.resolve };
}

describe("which live streams end when a member's sessions are revoked", () => {
  // The event names the one session to keep, not the ones to close: a plain logout revokes without
  // an event, so a list of revoked sessions would leave the stream of session C open.
  test("enabling MFA keeps the caller's stream, closes even a logged-out session's", async () => {
    const email = "mfa-scope-a@example.com";
    await http.seedUser(email, PASSWORD);
    const sessionA = await http.login(email, PASSWORD);
    const sessionB = await http.login(email, PASSWORD);
    const sessionC = await http.login(email, PASSWORD);
    const streamA = await openStream(sessionA);
    const streamB = await openStream(sessionB);
    const streamC = await openStream(sessionC);
    const writeAsA = async (type: string, payload: unknown) => {
      const response = await http.authedPost("/api/write", sessionA.token, { type, payload });
      expect(response.status).toBe(200);
      return (await response.json()).data;
    };

    expect((await http.authedPost("/api/auth/logout", sessionC.token)).status).toBe(200);
    const start = await writeAsA(AuthMfaHandlers.enableStart, { accountLabel: email });
    await writeAsA(AuthMfaHandlers.enableConfirm, confirmationOf(start));
    await stack.eventDispatcher?.runOnce();

    // B and C first: their rejection proves the publish reached every listener, so A cannot pass
    // merely by being slow.
    await expect(streamB.next()).rejects.toMatchObject({ code: "access_denied" });
    await expect(streamC.next()).rejects.toMatchObject({ code: "access_denied" });
    streamA.release();
    expect(await streamA.next()).toEqual({ done: false, value: { phase: "survived" } });
  });

  test("a role change names no session to keep and closes every stream", async () => {
    const email = "mfa-scope-b@example.com";
    const { userId } = await http.seedUser(email, PASSWORD);
    const streamA = await openStream(await http.login(email, PASSWORD));
    const streamB = await openStream(await http.login(email, PASSWORD));

    await http.updateMemberRoles(userId, ["Admin"]);
    await stack.eventDispatcher?.runOnce();

    await expect(streamA.next()).rejects.toMatchObject({ code: "access_denied" });
    await expect(streamB.next()).rejects.toMatchObject({ code: "access_denied" });
  });
});
