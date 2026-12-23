// The reconnect form replaces the credentials of an existing mailbox: a good login brings the same
// account back to active with a working credential, a failed check changes neither status nor
// secret. The owner alone may do it for a personal mailbox (a plain "User" is enough), an admin
// alone for a shared one; everyone else gets the answer of a missing account and no login is tried.
//
// The login cases need greenmail with its SMTPS port (see mail-stage.ts) and skip without it.

import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import {
  InboundMailAccountStatuses,
  InboundMailFoundationHandlers,
} from "../../inbound-mail-foundation/index.ts";
import { markEvents } from "../../readiness/__tests__/readiness-test-stack.ts";
import { createReadinessFeature } from "../../readiness/feature.ts";
import {
  IMAP_CONNECT_ERRORS,
  IMAP_RECONNECT_ERRORS,
  ImapHandlers,
  ImapQueries,
} from "../constants.ts";
import { greenmailAvailable } from "./greenmail-availability.ts";
import {
  IMAP_PORT,
  IMAPS_PORT,
  LOGIN_FORM,
  mailStackForSuite,
  SMTPS_PORT,
  systemAdminOf,
  TLS_HOST,
  WRONG_PASSWORD,
} from "./mail-stage.ts";

const greenmailUp = await greenmailAvailable("reconnect-mailbox", [
  { host: TLS_HOST, port: IMAPS_PORT },
  { host: TLS_HOST, port: IMAP_PORT },
]);
const smtpsUp =
  greenmailUp &&
  (await greenmailAvailable("reconnect-mailbox (SMTPS)", [{ host: TLS_HOST, port: SMTPS_PORT }]));

const { stack, connectAccount, disconnect, accountsOf, secretsOf, probedMailbox } =
  mailStackForSuite({ features: [createReadinessFeature()], jobs: { consumerLane: "worker" } });

async function connectBrokenAccount(admin: SessionUser, scope: "shared" | "user" = "shared") {
  const accountId = await connectAccount(admin, { scope });
  await stack.dispatcher.write(
    InboundMailFoundationHandlers.updateAccount,
    { accountId, status: InboundMailAccountStatuses.authError },
    systemAdminOf(admin),
  );
  expect(await accountsOf(admin)).toEqual([
    expect.objectContaining({ id: accountId, status: "auth_error" }),
  ]);
  return accountId;
}

type FormOverrides = { readonly password?: string; readonly trustedAuthservId?: string };

const reconnect = (user: SessionUser, accountId: string, overrides: FormOverrides = {}) =>
  stack.http.writeOk<{ accountId: string }>(
    ImapHandlers.reconnectMailbox,
    { accountId, ...LOGIN_FORM, ...overrides },
    user,
  );
const reconnectError = (user: SessionUser, accountId: string, overrides: FormOverrides = {}) =>
  stack.http.writeErr(
    ImapHandlers.reconnectMailbox,
    { accountId, ...LOGIN_FORM, ...overrides },
    user,
  );
const prefillOf = (user: SessionUser, accountId: string) =>
  stack.http.queryOk<Record<string, unknown> | null>(
    ImapQueries.reconnectPrefill,
    { accountId },
    user,
  );

describe("a good login", () => {
  test.skipIf(!smtpsUp)(
    "by any admin puts a shared mailbox back to active with a credential the probe can use",
    async () => {
      const admin = userOfNewTenant();
      const id = await connectBrokenAccount(admin);
      expect(await secretsOf(admin)).toEqual([]);

      const result = await reconnect(colleagueOf(admin), id);

      expect(result.accountId).toBe(id);
      expect(await accountsOf(admin)).toEqual([expect.objectContaining({ id, status: "active" })]);
      const [secret] = await secretsOf(admin);
      expect(secret?.metadata.redactedPreview).toBe("IMAP login");
      expect(await probedMailbox(admin)).toMatchObject({ status: "ok", targetId: id });
      // The whole answer: the password is not part of it.
      expect(await prefillOf(admin, id)).toEqual({
        accountId: id,
        displayName: "Office",
        host: TLS_HOST,
        port: IMAPS_PORT,
        user: LOGIN_FORM.user,
        smtpHost: TLS_HOST,
        smtpPort: SMTPS_PORT,
        trustedAuthservId: "",
      });
    },
  );

  test.skipIf(!smtpsUp)(
    "by the owner with only the User role puts a personal mailbox back to active",
    async () => {
      const admin = userOfNewTenant();
      const id = await connectBrokenAccount(admin, "user");
      const owner = { ...admin, roles: ["User"] };

      const result = await reconnect(owner, id);

      expect(result.accountId).toBe(id);
      expect(await accountsOf(admin)).toEqual([expect.objectContaining({ id, status: "active" })]);
      expect(await secretsOf(admin)).toHaveLength(1);
      expect((await prefillOf(owner, id))?.["accountId"]).toBe(id);
    },
  );

  test.skipIf(!smtpsUp)("reconnects a disconnected account in place", async () => {
    const admin = userOfNewTenant();
    const id = await connectAccount(admin);
    await disconnect(admin, id);

    const result = await reconnect(admin, id);

    expect(result.accountId).toBe(id);
    expect(await accountsOf(admin)).toEqual([expect.objectContaining({ id, status: "active" })]);
    expect(await secretsOf(admin)).toHaveLength(1);
  });

  test.skipIf(!smtpsUp)(
    "sets, keeps and clears the sender-check id; the owner form without the field keeps it",
    async () => {
      const admin = userOfNewTenant();
      const id = await connectBrokenAccount(admin);
      await stack.http.writeOk(
        InboundMailFoundationHandlers.setTrustedAuthservId,
        { accountId: id, trustedAuthservId: "mx.example.com" },
        admin,
      );
      const reconnectedWith = async (overrides: FormOverrides) => {
        await reconnect(admin, id, overrides);
        return accountsOf(admin);
      };
      const active = (trustedAuthservId: string | null) => [
        expect.objectContaining({ id, status: "active", trustedAuthservId }),
      ];

      expect(await reconnectedWith({})).toEqual(active("mx.example.com"));
      expect(await reconnectedWith({ trustedAuthservId: "MX.Example.Test" })).toEqual(
        active("mx.example.test"),
      );
      expect(await reconnectedWith({})).toEqual(active("mx.example.test"));
      expect(await reconnectedWith({ trustedAuthservId: "" })).toEqual(active(null));
    },
  );
});

describe("a refused form changes nothing", () => {
  test.skipIf(!greenmailUp)("a rejected login", async () => {
    const admin = userOfNewTenant();
    const id = await connectBrokenAccount(admin);
    const newEvents = await markEvents(stack);

    const error = await reconnectError(admin, id, { password: WRONG_PASSWORD });

    expect(error.i18nKey).toBe(IMAP_CONNECT_ERRORS.loginRejected.i18nKey);
    expect(JSON.stringify(error)).not.toContain(WRONG_PASSWORD);
    expect(await accountsOf(admin)).toEqual([
      expect.objectContaining({ id, status: "auth_error" }),
    ]);
    expect(await secretsOf(admin)).toEqual([]);
    expect(await newEvents()).toEqual([]);
  });

  test.each<[string, "shared" | "user", (admin: SessionUser) => SessionUser]>([
    ["an admin of another tenant", "shared", () => userOfNewTenant()],
    ["a plain member, for a shared mailbox", "shared", (admin) => colleagueOf(admin, ["User"])],
    ["another member, for a personal mailbox", "user", (admin) => colleagueOf(admin, ["User"])],
    ["another admin, for a personal mailbox", "user", (admin) => colleagueOf(admin)],
  ])("%s is told the mailbox does not exist", async (_name, scope, callerFor) => {
    const admin = userOfNewTenant();
    const id = await connectBrokenAccount(admin, scope);
    const caller = callerFor(admin);

    expect((await reconnectError(caller, id)).httpStatus).toBe(404);

    expect(await prefillOf(caller, id)).toBeNull();
    expect(await accountsOf(admin)).toEqual([
      expect.objectContaining({ id, status: "auth_error" }),
    ]);
    expect(await secretsOf(admin)).toEqual([]);
  });

  test("a mailbox of another provider", async () => {
    const admin = userOfNewTenant();
    const id = await connectAccount(admin, { provider: "m365-graph" });

    const error = await reconnectError(admin, id);

    expect(error.i18nKey).toBe(IMAP_RECONNECT_ERRORS.notPasswordImap.i18nKey);
    expect(await secretsOf(admin)).toEqual([]);
  });
});
