// The connect forms check the IMAP login before anything is stored: a good login leaves an active
// account whose stored credential the mailbox probe can use, a failed one leaves no account and no
// secret, and the password shows up in no event, row or error. connect-mailbox is the admin's form
// for a shared mailbox, connect-my-mailbox a member's form for the own address, which never takes
// over a foreign or shared mailbox.
//
// The login cases need greenmail (see mail-stage.ts), the good ones also its SMTPS port. The
// provider allows 20 logins per host and user in 10 minutes across tenants, this file uses 18.

import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import {
  InboundMailConnectErrors,
  InboundMailFoundationHandlers,
  inboundCredentialSecretKey,
} from "../../inbound-mail-foundation/index.ts";
import { markEvents } from "../../readiness/__tests__/readiness-test-stack.ts";
import { createReadinessFeature } from "../../readiness/feature.ts";
import { seedUser } from "../../user/seeding.ts";
import { IMAP_CONNECT_ERRORS, ImapHandlers, SMTP_CONNECT_ERRORS } from "../constants.ts";
import { greenmailAvailable } from "./greenmail-availability.ts";
import {
  ADDRESS,
  accountPayload,
  IMAP_PORT,
  IMAPS_PORT,
  IP_LITERAL_HOST,
  LOGIN_FORM,
  mailStackForSuite,
  PASSWORD,
  resolveMailHostsWith,
  SMTPS_PORT,
  systemAdminOf,
  TLS_HOST,
  unresolvable,
  WRONG_PASSWORD,
} from "./mail-stage.ts";

const greenmailUp = await greenmailAvailable("connect-mailbox", [
  { host: TLS_HOST, port: IMAPS_PORT },
  { host: TLS_HOST, port: IMAP_PORT },
]);
const smtpsUp =
  greenmailUp &&
  (await greenmailAvailable("connect-mailbox (SMTPS)", [{ host: TLS_HOST, port: SMTPS_PORT }]));

const { stack, connectAccount, disconnect, accountsOf, secretsOf, probedMailbox } =
  mailStackForSuite({ features: [createReadinessFeature()], jobs: { consumerLane: "worker" } });

const FORM = { displayName: "Office", address: ADDRESS, ...LOGIN_FORM };
type FormOverrides = Partial<typeof FORM> & { readonly secure?: boolean };

const { connectMailbox, connectMyMailbox } = ImapHandlers;
type ConnectForm = typeof connectMailbox | typeof connectMyMailbox;

async function connect(form: ConnectForm, user: SessionUser, overrides: FormOverrides = {}) {
  const payload = { ...FORM, ...overrides };
  return (await stack.http.writeOk<{ accountId: string }>(form, payload, user)).accountId;
}
const connectError = (form: ConnectForm, user: SessionUser, overrides: FormOverrides = {}) =>
  stack.http.writeErr(form, { ...FORM, ...overrides }, user);

/** The login address of the member is the mailbox address of the form. */
async function memberOf(admin: SessionUser, roles = ["User"]): Promise<SessionUser> {
  const person = { email: ADDRESS, displayName: "Member", emailVerified: true };
  return { ...admin, id: (await seedUser(stack.db, person)).id, roles };
}

type Refusal = {
  readonly form: ConnectForm;
  readonly roles?: string[];
  readonly overrides: FormOverrides;
  readonly expected: { readonly httpStatus?: number; readonly i18nKey?: string };
};

async function expectRefusedAndNothingStored({ form, roles, overrides, expected }: Refusal) {
  const admin = userOfNewTenant();
  const caller = await memberOf(admin, roles);
  const newEvents = await markEvents(stack);

  const error = await connectError(form, caller, { password: WRONG_PASSWORD, ...overrides });

  expect(error).toMatchObject(expected);
  expect(JSON.stringify(error)).not.toMatch(
    new RegExp(`${WRONG_PASSWORD}|${PASSWORD}|unknown-host`),
  );
  expect(await accountsOf(admin)).toEqual([]);
  expect(await secretsOf(admin)).toEqual([]);
  expect(await newEvents()).toEqual([]);
}

const LOGIN_REJECTED = { i18nKey: IMAP_CONNECT_ERRORS.loginRejected.i18nKey };
const ADMIN = ["TenantAdmin"];

describe("a refused form names the cause and stores nothing", () => {
  test.skipIf(!greenmailUp).each<[string, Refusal]>([
    [
      "a rejected login",
      { form: connectMailbox, roles: ADMIN, overrides: {}, expected: LOGIN_REJECTED },
    ],
    [
      "a member's rejected login",
      { form: connectMyMailbox, overrides: {}, expected: LOGIN_REJECTED },
    ],
    [
      // Bun rejects the `servername: false` imapflow sets for IP literals; before the fix this
      // failed while connecting, long before the server could answer the login.
      "an IP-literal host reaches the login over TLS",
      {
        form: connectMailbox,
        roles: ADMIN,
        overrides: { host: IP_LITERAL_HOST },
        expected: LOGIN_REJECTED,
      },
    ],
    [
      "a plaintext IMAP port gets no login, even when the payload asks for it",
      {
        form: connectMailbox,
        roles: ADMIN,
        overrides: { port: IMAP_PORT, password: PASSWORD, secure: false },
        expected: { i18nKey: IMAP_CONNECT_ERRORS.tlsFailed.i18nKey },
      },
    ],
  ])("%s", (_name, refusal) => expectRefusedAndNothingStored(refusal));

  test.each<[string, Refusal]>([
    [
      "a host that does not resolve",
      {
        form: connectMailbox,
        roles: ADMIN,
        overrides: { host: "imap.unknown-host.example" },
        expected: { i18nKey: IMAP_CONNECT_ERRORS.hostUnreachable.i18nKey },
      },
    ],
    [
      "invalid fields",
      {
        form: connectMailbox,
        roles: ADMIN,
        overrides: { port: 0, address: "not-an-address" },
        expected: { httpStatus: 400 },
      },
    ],
    [
      "a user without a mail member role",
      { form: connectMyMailbox, roles: ["Guest"], overrides: {}, expected: { httpStatus: 403 } },
    ],
    [
      "a foreign address in the member's form, before any login is tried",
      {
        form: connectMyMailbox,
        overrides: { address: "info@example.com" },
        expected: { i18nKey: InboundMailConnectErrors.personalAddressNotOwn.i18nKey },
      },
    ],
  ])("%s", (_name, refusal) => {
    resolveMailHostsWith(unresolvable);
    return expectRefusedAndNothingStored(refusal);
  });

  test.skipIf(!greenmailUp)("an unreachable outgoing port names the entered port", async () => {
    const error = await connectError(connectMailbox, userOfNewTenant(), { smtpPort: 2 });

    expect(error.i18nKey).toBe(SMTP_CONNECT_ERRORS.connectFailed.i18nKey);
    expect(error.i18nParams).toEqual({ port: 2 });
  });

  test("tenants probing the same host and user share one budget", async () => {
    resolveMailHostsWith(unresolvable);
    const host = `imap.${crypto.randomUUID()}.example`;
    const budget = 20;

    for (let attempt = 0; attempt < budget; attempt += 1) {
      const error = await connectError(connectMailbox, userOfNewTenant(), { host });
      expect(error.i18nKey).toBe(IMAP_CONNECT_ERRORS.hostUnreachable.i18nKey);
    }
    const limited = await connectError(connectMailbox, userOfNewTenant(), { host });

    expect(limited.httpStatus).toBe(429);
  });
});

describe("connect-mailbox", () => {
  test.skipIf(!smtpsUp)("a good login connects an active mailbox the probe can reach", async () => {
    const admin = userOfNewTenant();
    const newEvents = await markEvents(stack);

    const id = await connect(connectMailbox, admin, { secure: false });

    const accounts = await accountsOf(admin);
    expect(accounts).toEqual([expect.objectContaining({ id, status: "active", provider: "imap" })]);
    const [secret] = await secretsOf(admin);
    expect(secret?.metadata.redactedPreview).toBe("IMAP login");
    expect(Bun.inspect(await newEvents(), { depth: 10 })).not.toContain(PASSWORD);
    expect(JSON.stringify(accounts)).not.toContain(PASSWORD);
    expect(await probedMailbox(admin)).toMatchObject({ status: "ok", targetId: id });
    expect(await accountsOf(userOfNewTenant())).toEqual([]);
  });

  test.skipIf(!smtpsUp)("a good login on an IP-literal host connects", async () => {
    const admin = userOfNewTenant();

    const id = await connect(connectMailbox, admin, { host: IP_LITERAL_HOST, secure: true });

    expect(await accountsOf(admin)).toEqual([
      expect.objectContaining({ id, status: "active", provider: "imap" }),
    ]);
  });

  test.skipIf(!smtpsUp)(
    "the same address after a disconnect reopens the account with the new secret",
    async () => {
      const admin = userOfNewTenant();
      const id = await connect(connectMailbox, admin);
      const [firstSecret] = await secretsOf(admin);
      await disconnect(admin, id);
      expect(await accountsOf(admin)).toEqual([
        expect.objectContaining({ status: "disconnected" }),
      ]);

      expect(await connect(connectMailbox, admin)).toBe(id);

      expect(await accountsOf(admin)).toEqual([expect.objectContaining({ id, status: "active" })]);
      const secrets = await secretsOf(admin);
      expect(secrets).toHaveLength(1);
      expect(JSON.stringify(secrets[0])).not.toBe(JSON.stringify(firstSecret));
    },
  );

  test.skipIf(!smtpsUp)(
    "a disconnected personal mailbox does not lock the address, a new shared one is created",
    async () => {
      const owner = userOfNewTenant();
      const personalId = await connectAccount(owner, { scope: "user" });
      await disconnect(owner, personalId);

      const sharedId = await connect(connectMailbox, colleagueOf(owner));

      expect(sharedId).not.toBe(personalId);
      const accounts = await accountsOf(owner);
      expect(accounts).toHaveLength(2);
      expect(accounts).toContainEqual(
        expect.objectContaining({ id: personalId, status: "disconnected" }),
      );
      expect(accounts).toContainEqual(
        expect.objectContaining({ id: sharedId, status: "active", provider: "imap" }),
      );
      expect((await secretsOf(owner)).map(({ key }) => key)).toEqual([
        inboundCredentialSecretKey(sharedId),
      ]);
    },
  );
});

describe("connect-my-mailbox", () => {
  test.skipIf(!smtpsUp).each([
    ["a member with only the User role connects a personal mailbox", ADDRESS],
    ["the own address matches case-insensitively", "TestUser@EXAMPLE.com"],
  ])("%s", async (_name, address) => {
    const admin = userOfNewTenant();
    const member = await memberOf(admin);

    const id = await connect(connectMyMailbox, member, { address });

    const mine = [expect.objectContaining({ id, status: "active", ownerUserId: member.id })];
    expect(await accountsOf(member)).toEqual(mine);
    expect(await accountsOf(admin)).toEqual(mine);
    expect(await secretsOf(admin)).toHaveLength(1);
  });

  test("the own address in other casing reaches the login check", async () => {
    const member = await memberOf(userOfNewTenant());

    const error = await connectError(connectMyMailbox, member, {
      address: "TestUser@EXAMPLE.com",
      host: IP_LITERAL_HOST,
      port: 1,
      user: "nobody",
    });

    expect(error.i18nKey).toBe(IMAP_CONNECT_ERRORS.connectFailed.i18nKey);
  });

  test.skipIf(!smtpsUp)(
    "the member's own disconnected mailbox is reopened under its account id",
    async () => {
      const admin = userOfNewTenant();
      const member = await memberOf(admin);
      const id = await connect(connectMyMailbox, member);
      await disconnect(admin, id);

      expect(await connect(connectMyMailbox, member)).toBe(id);

      expect(await accountsOf(member)).toEqual([
        expect.objectContaining({ id, status: "active", ownerUserId: member.id }),
      ]);
      expect(await secretsOf(admin)).toHaveLength(1);
    },
  );

  // Refused while the mailbox is live and after it was disconnected; it stays as it was.
  async function expectAddressTaken(admin: SessionUser, roles: string[], owner: string | null) {
    const [taken] = await accountsOf(admin);
    const id = taken?.id ?? "";
    const caller = await memberOf(admin, roles);

    const live = await connectError(connectMyMailbox, caller);
    await disconnect(admin, id);
    const disconnected = await connectError(connectMyMailbox, caller);

    expect([live.i18nKey, disconnected.i18nKey]).toEqual([
      InboundMailConnectErrors.addressAlreadyConnected.i18nKey,
      InboundMailConnectErrors.addressDisconnected.i18nKey,
    ]);
    expect(await accountsOf(admin)).toEqual([
      expect.objectContaining({ id, status: "disconnected", ownerUserId: owner }),
    ]);
    expect(await secretsOf(admin)).toEqual([]);
  }

  test.skipIf(!smtpsUp).each([["User"], ["TenantAdmin"]])(
    "a mailbox of another member is refused to a %s, also after a disconnect",
    async (role) => {
      const admin = userOfNewTenant();
      const owner = colleagueOf(admin, ["User"]);
      // The OAuth callback's path: the system user connects on behalf of the owner.
      await stack.dispatcher.write(
        InboundMailFoundationHandlers.connectAccount,
        accountPayload({ scope: "user", ownerUserIdOverride: owner.id }),
        systemAdminOf(admin),
      );

      await expectAddressTaken(admin, [role], owner.id);
    },
  );

  test.skipIf(!smtpsUp)("a shared mailbox is refused, also after a disconnect", async () => {
    const admin = userOfNewTenant();
    await connectAccount(admin);

    await expectAddressTaken(admin, ["User"], null);
  });
});

describe("connect-account is admin-only", () => {
  test.each([["User"], ["Guest"]])(
    "a %s gets 403 for both scopes and claims no address",
    async (role) => {
      const admin = userOfNewTenant();
      const caller = colleagueOf(admin, [role]);
      const { connectAccount: handler } = InboundMailFoundationHandlers;

      const personal = await stack.http.writeErr(
        handler,
        accountPayload({ scope: "user" }),
        caller,
      );
      const shared = await stack.http.writeErr(
        handler,
        accountPayload({ scope: "shared" }),
        caller,
      );

      expect([personal.httpStatus, shared.httpStatus]).toEqual([403, 403]);

      expect(await accountsOf(admin)).toEqual([]);
    },
  );

  test("an admin connects a shared mailbox", async () => {
    const admin = userOfNewTenant();

    await connectAccount(admin);

    expect(await accountsOf(admin)).toEqual([expect.objectContaining({ ownerUserId: null })]);
  });
});
