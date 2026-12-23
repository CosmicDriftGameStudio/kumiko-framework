// Opt-in live IMAP test against greenmail (see mail-stage.ts).
//
// Runs ONLY when the server is reachable (top-level probe); otherwise all
// tests are visibly skipped instead of failing. Verifies fetch backfill and
// the incremental cursor, IDLE push < 5 s, and auth errors → InboundAuthError.
//
// **Provider-level test:** tests the plugin's imapflow wiring against a real
// IMAP server. The ctx is the narrow InboundMailContext of the provider
// contract (not a HandlerContext); the secret-slot read uses a minimal
// SecretsContext. The full dispatcher path is covered in
// inbound-mail-foundation.integration.test.ts.

import { describe, expect, test } from "bun:test";
import { createSecret, type SecretsContext } from "@cosmicdrift/kumiko-framework/secrets";
import { withEnvForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { MAIL_ALLOWED_PRIVATE_HOSTS_ENV_VAR } from "../../foundation-shared/index.ts";
import { describeInboundMailProviderContract } from "../../inbound-mail-foundation/__tests__/inbound-mail-provider-contract.ts";
import {
  type InboundMailContext,
  isInboundAuthError,
  type MailAccountRecord,
  type RawInboundMessage,
} from "../../inbound-mail-foundation/index.ts";
import { imapInboundMailPlugin } from "../feature.ts";
import { greenmailAvailable } from "./greenmail-availability.ts";
import {
  ADDRESS,
  IMAP_PORT,
  LIVE_HOST,
  MAIL_USER,
  PASSWORD,
  plainCredential,
  sendTestMail,
} from "./mail-stage.ts";

// greenmail runs on a loopback address, which the host policy refuses for a tenant's server.
withEnvForSuite({ [MAIL_ALLOWED_PRIVATE_HOSTS_ENV_VAR]: LIVE_HOST });

const available = await greenmailAvailable("imap-live", [{ host: LIVE_HOST, port: IMAP_PORT }]);

/** Minimal SecretsContext for the provider contract ctx; it supplies the
 *  credential document without the database. */
function ctxWithPassword(password: string): InboundMailContext {
  const doc = JSON.stringify(plainCredential(MAIL_USER, password));
  return {
    // Worker identity used for secret-read auditing (requireSecretsContext).
    auditUserId: "imap-live-test",
    secrets: {
      get: async () => createSecret(doc),
      has: async () => true,
      set: async () => {},
      delete: async () => {},
    } as unknown as SecretsContext, // @cast-boundary test-double; only get()/has() are read
  };
}

const account: MailAccountRecord = {
  id: "00000000-0000-4000-8000-000000001a01",
  tenantId: "00000000-0000-4000-8000-000000004242",
  provider: "imap",
  authMethod: "password",
  ownerUserId: null,
  address: ADDRESS,
  displayName: "Live-Test",
  status: "active",
  watchState: "idle",
};

describe.skipIf(!available)("imap-live: real server (greenmail)", () => {
  test("verify accepts the login, a wrong password is an InboundAuthError", async () => {
    await imapInboundMailPlugin.verify(ctxWithPassword(PASSWORD), account);

    const refusal = await imapInboundMailPlugin.verify(ctxWithPassword("wrong-pass"), account).then(
      () => "accepted",
      (error: unknown) => error,
    );
    expect(isInboundAuthError(refusal)).toBe(true);
  });

  test("fetch backfills the mail, the cursor then brings nothing new", async () => {
    const ctx = ctxWithPassword(PASSWORD);
    const subject = `backfill-${crypto.randomUUID()}`;
    await sendTestMail(subject, "Hallo aus dem Live-Test");

    const first = await imapInboundMailPlugin.fetch(ctx, account, null, {
      backfillWindowDays: 1,
      maxMessages: 50,
    });
    const match = first.messages.find((m) => m.subject === subject);
    expect(match).toBeDefined();
    expect(match?.from).toContain("sender@example.com");
    expect(match?.snippet).toContain("Hallo aus dem Live-Test");
    expect(match?.rawMime).not.toBeNull();
    expect(typeof first.nextCursor["uidValidity"]).toBe("string");
    expect(typeof first.nextCursor["lastUid"]).toBe("number");

    // Incremental from the cursor: nothing new.
    const second = await imapInboundMailPlugin.fetch(ctx, account, first.nextCursor, {
      backfillWindowDays: 1,
      maxMessages: 50,
    });
    expect(second.messages).toHaveLength(0);
    expect(second.nextCursor["lastUid"]).toBe(first.nextCursor["lastUid"]);
  });

  test("watch (IDLE) pushes a new mail in under 5 s", async () => {
    const ctx = ctxWithPassword(PASSWORD);
    const subject = `idle-${crypto.randomUUID()}`;

    const pushed = new Promise<readonly RawInboundMessage[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("IDLE push not received within 5s")), 5_000);
      void imapInboundMailPlugin
        .watch?.(ctx, account, {
          onMessages: async (msgs) => {
            if (msgs.some((m) => m.subject === subject)) {
              clearTimeout(timer);
              resolve(msgs);
            }
          },
          onError: (err) => {
            clearTimeout(timer);
            reject(err instanceof Error ? err : new Error(String(err)));
          },
        })
        .then((stop) => {
          // Send the message only after the IDLE connection has been established.
          void sendTestMail(subject, "IDLE push").catch(reject);
          // Stop the watcher when the pushed promise settles to clean it up.
          void pushed.finally(() => void stop().catch(() => {}));
        }, reject);
    });

    const msgs = await pushed;
    expect(msgs.some((m) => m.subject === subject)).toBe(true);
  });
});

describeInboundMailProviderContract(
  "imap (greenmail)",
  () => ({
    plugin: imapInboundMailPlugin,
    ctx: ctxWithPassword(PASSWORD),
    account,
    seed: (subject) => sendTestMail(subject, "contract seed"),
  }),
  { skip: !available, hasWatch: Boolean(imapInboundMailPlugin.watch), timeout: 20_000 },
);
