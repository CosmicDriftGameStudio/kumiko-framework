// One mailbox per address and what happens to it afterwards: switched off, back on under the same
// id and cursor, renamed, and by whom. The screen definitions are checked against the same
// handlers.

import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { loadAggregate } from "@cosmicdrift/kumiko-framework/event-store";
import { colleagueOf, outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import {
  IMAP_PROVIDER_KEY,
  InboundMailConnectErrors,
  InboundMailFoundationHandlers,
  InboundMailFoundationQueries,
  inboundCredentialSecretKey,
  MailAccountReactivationPaths,
} from "../constants.ts";
import { MAIL_ACCOUNT_UPDATED_EVENT_QN } from "../events.ts";
import { resolveInboundMailRoles } from "../mail-roles.ts";
import {
  createMailAccountEditScreen,
  createMailAccountListScreen,
  createMyMailAccountListScreen,
  MY_IMAP_RECONNECT_SCREEN_ID,
} from "../screens.ts";
import {
  accountPayload,
  type ListedAccount,
  mailAdmin,
  mailbox,
  mailStackForSuite,
  syncedMailbox,
} from "./mail-stage.ts";

const { connectAccount, disconnectAccount, updateAccount } = InboundMailFoundationHandlers;
const { passwordForm, oauthFlow } = MailAccountReactivationPaths;

const mail = mailStackForSuite();

const tryConnect = async (user: SessionUser, overrides: Parameters<typeof accountPayload>[0]) =>
  outcomeOf(await mail.stack.http.write(connectAccount, accountPayload(overrides), user));
const tryReactivate = async (user: SessionUser, accountId: string) =>
  outcomeOf(await mail.reactivate(user, accountId));
const statusOf = async (accountId: string) => (await mail.accountRow(accountId))["status"];
const statusesOf = async (user: SessionUser) =>
  Object.fromEntries(
    [...(await mail.listedAccounts(user)).values()].map(({ id, status }) => [id, status]),
  );
const refusedAs = ({ reason }: { reason: string }) => `422 ${reason}`;

describe("one mailbox per address", () => {
  test("connecting a live address again is refused, regardless of case", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);

    expect(await tryConnect(admin, { address: "Inbox@Tenant.example" })).toBe(
      refusedAs(InboundMailConnectErrors.addressAlreadyConnected),
    );
    expect(await statusesOf(admin)).toEqual({ [accountId]: "active" });
  });

  test("two concurrent connects of one address create a single account", async () => {
    const admin = mailAdmin();

    const outcomes = await Promise.all([
      tryConnect(admin, { address: "race@tenant.example" }),
      tryConnect(admin, { address: "Race@Tenant.example" }),
    ]);

    expect(outcomes.sort()).toEqual([
      "200",
      refusedAs(InboundMailConnectErrors.addressAlreadyConnected),
    ]);
    expect(await mail.listedAccounts(admin)).toHaveProperty("size", 1);
  });

  test("a disconnected personal mailbox does not lock its address for a shared one", async () => {
    const admin = mailAdmin();
    const personal = await mail.connect(admin, { scope: "user" });
    await mail.disconnect(admin, personal);

    const shared = await mail.stack.http.writeOk<{ accountId: string; reconnected: boolean }>(
      connectAccount,
      accountPayload(),
      admin,
    );

    expect(shared.reconnected).toBe(false);
    expect(await statusesOf(admin)).toEqual({
      [personal]: "disconnected",
      [shared.accountId]: "active",
    });
    expect((await mail.accountRow(shared.accountId))["ownerUserId"]).toBeNull();

    // With both switched off, a shared connect meets the shared one.
    await mail.disconnect(admin, shared.accountId);
    expect(await tryConnect(admin, {})).toBe(
      refusedAs(InboundMailConnectErrors.addressDisconnected),
    );
    expect(await statusesOf(admin)).toEqual({
      [personal]: "disconnected",
      [shared.accountId]: "disconnected",
    });
  });

  test.each(["password", "oauth"] as const)(
    "a disconnected %s mailbox is neither duplicated nor reopened by connecting again",
    async (authMethod) => {
      const admin = mailAdmin();
      const accountId = await mail.connect(admin, { authMethod });
      await mail.disconnect(admin, accountId);

      expect(await tryConnect(admin, { authMethod })).toBe(
        refusedAs(InboundMailConnectErrors.addressDisconnected),
      );
      expect(await statusesOf(admin)).toEqual({ [accountId]: "disconnected" });
    },
  );

  test("the OAuth callback finds the disconnected mailbox, off until the token is in", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin, { authMethod: "oauth" });
    await mail.disconnect(admin, accountId);

    const again = await mail.stack.http.writeOk(
      connectAccount,
      accountPayload({ authMethod: "oauth", ownerUserIdOverride: null }),
      admin,
    );

    expect(again).toMatchObject({ accountId, reconnected: true });
    expect(await statusOf(accountId)).toBe("disconnected");
  });
});

describe("reactivating a mailbox", () => {
  async function expectMissingCredential(admin: SessionUser, accountId: string) {
    const { reason, i18nKey } = InboundMailConnectErrors.credentialRequired;
    const { reactivateAccount } = InboundMailFoundationHandlers;
    const error = await mail.stack.http.writeErr(reactivateAccount, { accountId }, admin);
    expect(error).toMatchObject({ i18nKey, details: { reason } });
  }

  test("keeps the account id and the cursor, so nothing is imported twice", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);
    const supervisor = mail.supervisor();
    await mail.seed(accountId, "before-1", { text: "one" });
    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox("before-1"));

    await mail.disconnect(admin, accountId);
    await mail.seed(accountId, "while-off-1", { text: "two" });
    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toMatchObject({
      status: "disconnected",
      messages: ["before-1"],
    });

    await mail.storeCredential(admin, accountId);
    expect(await tryReactivate(admin, accountId)).toBe("200");
    await supervisor.pollOnce();
    expect(await mail.mailboxOf(accountId)).toEqual(syncedMailbox("before-1", "while-off-1"));
  });

  test("changes nothing on an active one", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);

    expect(await tryReactivate(admin, accountId)).toBe("200");
    expect(await mail.mailboxOf(accountId)).toEqual(mailbox());
  });

  test("needs a new credential after a disconnect, which removed the old one", async () => {
    const admin = mailAdmin();
    const accountId = await mail.connect(admin);
    const key = inboundCredentialSecretKey(accountId);
    await mail.storeCredential(admin, accountId);
    expect(await mail.secrets().has(admin.tenantId, key)).toBe(true);

    await mail.disconnect(admin, accountId);

    expect(await mail.secrets().has(admin.tenantId, key)).toBe(false);
    await expectMissingCredential(admin, accountId);
    expect(await statusOf(accountId)).toBe("disconnected");
  });

  test.each(["auth_error", "degraded"])(
    "a %s mailbox without a stored credential names the missing sign-in",
    async (status) => {
      const admin = mailAdmin();
      const accountId = await mail.connect(admin, { provider: IMAP_PROVIDER_KEY });
      await mail.updateAsSystem(admin, { accountId, status });

      await expectMissingCredential(admin, accountId);
      expect(await statusOf(accountId)).toBe(status);
    },
  );
});

describe("who reactivates a mailbox", () => {
  test("the owner alone re-arms a personal one, any tenant admin a shared one", async () => {
    const owner = mailAdmin();
    const otherAdmin = colleagueOf(owner);
    const connectImap = (scope: "shared" | "user", address: string) =>
      mail.connect(owner, { provider: IMAP_PROVIDER_KEY, scope, address });
    const shared = await connectImap("shared", "shared@tenant.example");
    const personal = await connectImap("user", "personal@tenant.example");
    const live = await connectImap("shared", "live@tenant.example");
    await mail.disconnect(owner, shared);
    await mail.disconnect(owner, personal);
    await mail.storeCredential(owner, personal);

    const waysBack = async (user: SessionUser) => {
      const listed = await mail.listedAccounts(user);
      return [shared, personal, live].map((id) => listed.get(id)?.reactivateVia);
    };
    expect(await waysBack(owner)).toStrictEqual([passwordForm, passwordForm, null]);
    expect(await waysBack(otherAdmin)).toStrictEqual([passwordForm, null, null]);

    expect(await tryReactivate(otherAdmin, personal)).toBe("403 not_mailbox_owner");
    expect(await statusOf(personal)).toBe("disconnected");
    expect(await tryReactivate(owner, personal)).toBe("200");
    expect(await statusOf(personal)).toBe("active");
  });

  test("a User re-arms the own personal one, a shared one stays with the admins", async () => {
    const admin = mailAdmin();
    const owner = colleagueOf(admin, ["User"]);
    // connect-account is admin-only; the OAuth callback connects for a user the same way.
    const personal = await mail.connect(admin, {
      scope: "user",
      address: "mine@tenant.example",
      ownerUserIdOverride: owner.id,
    });
    const shared = await mail.connect(admin, { address: "team@tenant.example" });
    for (const accountId of [personal, shared]) {
      await mail.disconnect(admin, accountId);
      await mail.storeCredential(admin, accountId);
    }

    expect(await tryReactivate(owner, personal)).toBe("200");
    expect(await tryReactivate(owner, shared)).toBe("403 not_mailbox_owner");
    expect(await statusesOf(admin)).toEqual({ [personal]: "active", [shared]: "disconnected" });
  });

  test("an OAuth mailbox goes through the sign-in, one without a form gets no action", async () => {
    const admin = mailAdmin();
    const oauth = await mail.connect(admin, { authMethod: "oauth", address: "a@tenant.example" });
    const formless = await mail.connect(admin, { address: "b@tenant.example" });
    const imap = { provider: IMAP_PROVIDER_KEY, address: "c@tenant.example" };
    const signInFailed = await mail.connect(admin, imap);
    await mail.disconnect(admin, oauth);
    await mail.disconnect(admin, formless);
    await mail.updateAsSystem(admin, { accountId: signInFailed, status: "auth_error" });

    const listed = await mail.listedAccounts(admin);
    expect(
      [oauth, formless, signInFailed].map((id) => listed.get(id)?.reactivateVia),
    ).toStrictEqual([oauthFlow, null, passwordForm]);
  });
});

describe("mailbox screens", () => {
  const roles = resolveInboundMailRoles();
  const listScreen = createMailAccountListScreen(roles);
  const myListScreen = createMyMailAccountListScreen(roles);
  const editScreen = createMailAccountEditScreen(roles);
  const actionOf = (screen: typeof listScreen, id: string) =>
    screen.rowActions?.find((candidate) => candidate.id === id);

  // Derived from the screen definition, so a changed mapping breaks the test below.
  function disconnectPayloadFor(row: Record<string, unknown>) {
    const action = actionOf(listScreen, "disconnect");
    if (action?.kind !== "writeHandler" || !action.payload || !("map" in action.payload)) {
      throw new Error("expected the disconnect row action to map row fields into the payload");
    }
    expect(action.handler).toBe(disconnectAccount);
    return Object.fromEntries(
      Object.entries(action.payload.map).map(([target, source]) => [target, row[source]]),
    );
  }

  test("the password form and the OAuth sign-in each follow their own reactivateVia", () => {
    const passwordRow = { field: "reactivateVia", eq: passwordForm };
    const oauthRow = { field: "reactivateVia", eq: oauthFlow };
    expect(actionOf(listScreen, "reactivate")?.visible).toEqual(passwordRow);
    expect(actionOf(listScreen, "reactivate-oauth")?.visible).toEqual(oauthRow);
    expect(actionOf(myListScreen, "reactivate-oauth")?.visible).toEqual(oauthRow);
    expect(actionOf(myListScreen, "reactivate")).toMatchObject({
      kind: "navigate",
      screen: MY_IMAP_RECONNECT_SCREEN_ID,
      visible: passwordRow,
    });
  });

  test("several mailboxes list, rename and disconnect via the screen payloads", async () => {
    expect(listScreen.query).toBe(InboundMailFoundationQueries.listAccounts);
    expect(editScreen.handler).toBe(updateAccount);
    expect(editScreen.fields["reason"]).toBeUndefined();

    const admin = mailAdmin();
    const team = await mail.connect(admin, { displayName: "Team", address: "a@tenant.example" });
    // A name pasted with spaces around it is stored trimmed.
    const billing = await mail.connect(admin, {
      displayName: " Billing",
      address: "b@tenant.example",
    });
    const listed = await mail.listedAccounts(admin);
    expect([...listed.keys()].sort()).toEqual([team, billing].sort());
    const fieldNames = [...listed.values()].flatMap((row) => Object.keys(row));
    expect(fieldNames.filter((name) => /secret|password|token/i.test(name))).toEqual([]);

    const renamed = { accountId: team, displayName: " Team inbox " };
    await mail.stack.http.writeOk(updateAccount, renamed, admin);
    const payload = disconnectPayloadFor(listed.get(billing) ?? {});
    await mail.stack.http.writeOk(disconnectAccount, payload, admin);

    const after = await mail.listedAccounts(admin);
    expect(after.get(team)).toMatchObject({ displayName: "Team inbox", status: "active" });
    expect(after.get(billing)).toMatchObject({ displayName: "Billing", status: "disconnected" });
    const pageOf = async (limit: number) =>
      (
        await mail.stack.http.queryOk<{ rows: ListedAccount[] }>(
          InboundMailFoundationQueries.listAccounts,
          { limit },
          admin,
        )
      ).rows.length;
    expect([await pageOf(200), await pageOf(1)]).toEqual([2, 1]);
  });

  test("the rename reason comes from the caller's role, a plain User changes nothing", async () => {
    const owner = mailAdmin();
    const tenantAdmin = colleagueOf(owner);
    const user = colleagueOf(owner, ["User"]);
    const accountId = await mail.connect(owner);
    const rename = async (caller: SessionUser, changes: Record<string, unknown>) =>
      outcomeOf(await mail.stack.http.write(updateAccount, { accountId, ...changes }, caller));

    const forged = { displayName: "Forged", reason: "watch_supervisor" };
    expect(await rename(tenantAdmin, forged)).toContain("field_requires_system_identity");
    expect(await rename(user, { displayName: "x" })).toStartWith("403");
    const disconnect = await mail.stack.http.write(disconnectAccount, { accountId }, user);
    expect(disconnect.status).toBe(403);
    expect(await rename(tenantAdmin, { displayName: "By tenant admin" })).toBe("200");
    expect(await rename(owner, { displayName: "By system admin" })).toBe("200");

    const events = await loadAggregate(mail.stack.db, accountId, owner.tenantId);
    expect(
      events
        .filter((event) => event.type === MAIL_ACCOUNT_UPDATED_EVENT_QN)
        .map((event) => event.metadata.headers?.["reason"]),
    ).toStrictEqual(["tenant_admin", "system_admin"]);
  });
});
