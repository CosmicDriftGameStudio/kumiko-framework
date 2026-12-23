// Disconnect and reconnect: the same address cannot be connected twice, a disconnected mailbox comes
// back as the same account (same stream, same sync cursor), so nothing is imported twice.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import { resetInboundInMemory, seedInboundMessage } from "../../inbound-provider-inmemory/index.ts";
import {
  InboundMailAccountStatuses,
  InboundMailConnectErrors,
  InboundMailFoundationHandlers,
  inboundCredentialSecretKey,
  inboundMessagesProjectionTable,
  mailAccountsProjectionTable,
  syncCursorTable,
} from "../index.ts";
import {
  adminFor,
  connectInMemoryAccount,
  createMailSupervisor,
  type MailTestStack,
  rawMsg,
  setupMailStack,
  storeAccountCredential,
} from "./mail-test-support.ts";

let env: MailTestStack;

beforeAll(async () => {
  env = await setupMailStack({ withFiles: false });
});

afterAll(async () => {
  await env.stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(() => {
  resetInboundInMemory();
});

function connectPayload(address: string, authMethod = "password") {
  return {
    provider: "inmemory",
    authMethod,
    displayName: "Team-Inbox",
    address,
    scope: "shared",
  };
}

type Admin = ReturnType<typeof adminFor>;

const connect = async (admin: Admin, payload: ReturnType<typeof connectPayload>, extra = {}) =>
  (await env.stack.http.writeOk(
    InboundMailFoundationHandlers.connectAccount,
    { ...payload, ...extra },
    admin,
  )) as { accountId: string; reconnected?: boolean };

const connectError = async (admin: Admin, payload: ReturnType<typeof connectPayload>) =>
  JSON.stringify(
    await env.stack.http.writeErr(InboundMailFoundationHandlers.connectAccount, payload, admin),
  );

const disconnect = (admin: Admin, accountId: string) =>
  env.stack.http.writeOk(InboundMailFoundationHandlers.disconnectAccount, { accountId }, admin);
const reactivate = (admin: Admin, accountId: string) =>
  env.stack.http.writeOk(InboundMailFoundationHandlers.reactivateAccount, { accountId }, admin);

const accountsOf = (admin: Admin) =>
  selectMany(env.stack.db, mailAccountsProjectionTable, { tenantId: admin.tenantId });
const statusOf = async (id: string) =>
  (await selectMany(env.stack.db, mailAccountsProjectionTable, { id }))[0]?.["status"];
const messagesOf = (accountId: string) =>
  selectMany(env.stack.db, inboundMessagesProjectionTable, { accountId });
const cursorsOf = (accountId: string) => selectMany(env.stack.db, syncCursorTable, { accountId });
const hasCredential = (admin: Admin, accountId: string) =>
  env.secrets.has(admin.tenantId, inboundCredentialSecretKey(accountId));

describe("one mailbox per address", () => {
  test("connecting a live address again is refused, regardless of case", async () => {
    const admin = adminFor(6301);
    await connectInMemoryAccount(env.stack, admin, "inbox@tenant.example");

    const error = await connectError(admin, connectPayload("Inbox@Tenant.example"));

    expect(error).toContain(InboundMailConnectErrors.addressAlreadyConnected.reason);
    expect(await accountsOf(admin)).toHaveLength(1);
  });

  test("two concurrent connects of one address create a single account", async () => {
    const admin = adminFor(6305);

    const outcomes = await Promise.allSettled([
      connect(admin, connectPayload("race@tenant.example")),
      connect(admin, connectPayload("Race@Tenant.example")),
    ]);

    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    expect(await accountsOf(admin)).toHaveLength(1);
  });

  test("a disconnected password mailbox is not silently duplicated", async () => {
    const admin = adminFor(6302);
    await disconnect(admin, await connectInMemoryAccount(env.stack, admin));

    const error = await connectError(admin, connectPayload("inbox@tenant.example"));

    expect(error).toContain(InboundMailConnectErrors.addressDisconnected.reason);
  });

  test("a disconnected personal mailbox does not lock the address for a shared one", async () => {
    const admin = adminFor(6306);
    const address = "shared@tenant.example";
    const personal = await connect(admin, connectPayload(address), { scope: "user" });
    await disconnect(admin, personal.accountId);

    const shared = await connect(admin, connectPayload(address));

    expect(shared.accountId).not.toBe(personal.accountId);
    expect(shared.reconnected).toBe(false);
    const rows = await accountsOf(admin);
    expect(rows.find((r) => r["id"] === shared.accountId)?.["ownerUserId"]).toBeNull();
    expect(rows.find((r) => r["id"] === personal.accountId)?.["status"]).toBe(
      InboundMailAccountStatuses.disconnected,
    );
  });

  test("with disconnected personal and shared mailboxes, a shared connect meets the shared one", async () => {
    const admin = adminFor(6307);
    const address = "both@tenant.example";
    const personal = await connect(admin, connectPayload(address), { scope: "user" });
    await disconnect(admin, personal.accountId);
    const shared = await connect(admin, connectPayload(address));
    await disconnect(admin, shared.accountId);

    const error = await connectError(admin, connectPayload(address));

    expect(error).toContain(InboundMailConnectErrors.addressDisconnected.reason);
    expect(await accountsOf(admin)).toHaveLength(2);
  });

  test("a disconnected OAuth mailbox is not reopened without the callback's owner override", async () => {
    const admin = adminFor(6304);
    const payload = connectPayload("oauth-plain@tenant.example", "oauth");
    const first = await connect(admin, payload);
    await disconnect(admin, first.accountId);

    const error = await connectError(admin, payload);

    expect(error).toContain(InboundMailConnectErrors.addressDisconnected.reason);
    expect(await statusOf(first.accountId)).toBe(InboundMailAccountStatuses.disconnected);
  });

  test("the OAuth callback finds the disconnected mailbox, off until the token is stored", async () => {
    const admin = adminFor(6303);
    const payload = connectPayload("oauth@tenant.example", "oauth");
    const first = await connect(admin, payload);
    await disconnect(admin, first.accountId);

    const second = await connect(admin, payload, { ownerUserIdOverride: null });

    expect(second.accountId).toBe(first.accountId);
    expect(second.reconnected).toBe(true);
    expect(await statusOf(first.accountId)).toBe(InboundMailAccountStatuses.disconnected);
  });
});

describe("reactivating a disconnected mailbox", () => {
  test("keeps the account id and the cursor, so nothing is imported twice", async () => {
    const admin = adminFor(6310);
    const accountId = await connectInMemoryAccount(env.stack, admin);
    await seedInboundMessage(accountId, rawMsg({ providerMessageId: "before-1", text: "one" }));
    const supervisor = createMailSupervisor(env.stack);
    await supervisor.pollOnce();
    const [cursorBefore] = await cursorsOf(accountId);
    expect(cursorBefore).toBeDefined();

    await disconnect(admin, accountId);
    await seedInboundMessage(accountId, rawMsg({ providerMessageId: "while-off-1", text: "two" }));
    await supervisor.pollOnce();
    expect(await messagesOf(accountId)).toHaveLength(1);

    await storeAccountCredential(env, admin.tenantId, accountId, admin.id);
    await reactivate(admin, accountId);
    await supervisor.pollOnce();

    expect(await statusOf(accountId)).toBe(InboundMailAccountStatuses.active);
    const messages = await messagesOf(accountId);
    expect(messages.map((m) => m["messageIdHeader"]).sort()).toEqual([
      "before-1@example.com",
      "while-off-1@example.com",
    ]);
    expect(await cursorsOf(accountId)).toHaveLength(1);
  });

  test("disconnecting removes the credential secret", async () => {
    const admin = adminFor(6312);
    const accountId = await connectInMemoryAccount(env.stack, admin);
    await storeAccountCredential(env, admin.tenantId, accountId, admin.id);
    expect(await hasCredential(admin, accountId)).toBe(true);

    await disconnect(admin, accountId);

    expect(await hasCredential(admin, accountId)).toBe(false);
  });

  test("reactivating a disconnected mailbox without a new credential is refused", async () => {
    const admin = adminFor(6313);
    const accountId = await connectInMemoryAccount(env.stack, admin);
    await storeAccountCredential(env, admin.tenantId, accountId, admin.id);
    await disconnect(admin, accountId);

    const error = await env.stack.http.writeErr(
      InboundMailFoundationHandlers.reactivateAccount,
      { accountId },
      admin,
    );

    expect(JSON.stringify(error)).toContain("credential_required");
    expect(await statusOf(accountId)).toBe(InboundMailAccountStatuses.disconnected);
  });

  test("only the owner reactivates a personal mailbox, not another tenant admin", async () => {
    const owner = adminFor(6314);
    const otherAdmin = createTestUser({
      id: 6315,
      tenantId: owner.tenantId,
      roles: ["TenantAdmin", "SystemAdmin"],
    });
    const payload = connectPayload("personal@tenant.example");
    const { accountId } = await connect(owner, payload, { scope: "user" });
    await disconnect(owner, accountId);
    await storeAccountCredential(env, owner.tenantId, accountId, owner.id);

    const denied = await env.stack.http.writeErr(
      InboundMailFoundationHandlers.reactivateAccount,
      { accountId },
      otherAdmin,
    );
    expect(JSON.stringify(denied)).toContain("not_mailbox_owner");
    expect(await statusOf(accountId)).toBe(InboundMailAccountStatuses.disconnected);

    await reactivate(owner, accountId);
    expect(await statusOf(accountId)).toBe(InboundMailAccountStatuses.active);
  });

  test("reactivating an active mailbox changes nothing", async () => {
    const admin = adminFor(6311);
    const accountId = await connectInMemoryAccount(env.stack, admin);

    await reactivate(admin, accountId);

    expect(await statusOf(accountId)).toBe(InboundMailAccountStatuses.active);
  });
});
