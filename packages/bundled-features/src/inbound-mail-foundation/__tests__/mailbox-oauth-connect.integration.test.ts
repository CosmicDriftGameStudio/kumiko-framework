// The connect route and its callback: who may start the sign-in, what the redirect carries, and
// what the callback refuses. The owner of a personal mailbox re-arms it through the same two
// routes, alone, and it is switched on only once the new token is stored. For a personal mailbox
// the account that signs in at the provider must be the mailbox itself.

import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { colleagueOf, outcomeOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { inboundCredentialSecretKey, MailAccountReactivationPaths } from "../index.ts";
import {
  bindingCookieFrom,
  CALLBACK_PATH,
  CALLBACK_URL,
  mailAdmin,
  mailStackForSuite,
  OAUTH_PROVIDER_KEY,
  stateFrom,
} from "./mail-stage.ts";

const mail = mailStackForSuite();

const mailUser = () => userOfNewTenant(["User"]);
const connectQuery = (scope: string, address = "inbox@acme.test") => ({
  provider: OAUTH_PROVIDER_KEY,
  scope,
  mailbox: address,
});

/** The refusal of a callback or connect response: `[outcome, message]`. */
async function refusalOf(response: Response) {
  const body: { error: { message: string } } = await response.clone().json();
  return [await outcomeOf(response), body.error.message];
}

async function accountIdOf(callback: Response): Promise<string> {
  const body: { connected: boolean; accountId: string } = await callback.json();
  expect(body.connected).toBe(true);
  return body.accountId;
}

const statusOf = async (accountId: string) => (await mail.accountRow(accountId))["status"];
const wayBackOf = async (user: SessionUser, accountId: string) =>
  (await mail.listedAccounts(user)).get(accountId)?.reactivateVia;

describe("starting the sign-in", () => {
  const admin = mailAdmin();
  const outsider = userOfNewTenant(["Accountant"]);

  test.each([
    ["without a session", undefined, connectQuery("shared"), "401"],
    [
      "without scope and mailbox",
      admin,
      { provider: OAUTH_PROVIDER_KEY },
      "400 invalid_connect_request",
    ],
    ["at an unknown provider", admin, { ...connectQuery("shared"), provider: "none" }, "404"],
    [
      "at a provider without a sign-in",
      admin,
      { ...connectQuery("shared"), provider: "inmemory" },
      "400 provider_has_no_oauth_flow",
    ],
    ["shared, without a mail role", outsider, connectQuery("shared"), "403 mail_role_required"],
    ["personal, without a mail role", outsider, connectQuery("user"), "403 mail_role_required"],
    ["shared, as a user", mailUser(), connectQuery("shared"), "403 shared_mailbox_requires_admin"],
  ])("is refused %s", async (_case, user, query, outcome) => {
    const refused = await mail.getConnect(query, user);

    expect(refused.headers.get("location")).toBeNull();
    expect(await outcomeOf(refused)).toStartWith(outcome);
  });

  test("redirects to the provider with the callback address and a state", async () => {
    const redirect = await mail.getConnect(connectQuery("shared"), admin);

    expect(redirect.status).toBe(302);
    const { origin, pathname, searchParams } = new URL(redirect.headers.get("location") ?? "");
    expect(origin + pathname).toBe("https://oauth.test/authorize");
    expect(searchParams.get("redirect_uri")).toBe(CALLBACK_URL);
    expect(searchParams.get("state")).toBeTruthy();

    const cookies = redirect.headers.getSetCookie().join("\n");
    expect(cookies).toContain("HttpOnly");
    expect(cookies).toContain("SameSite=Lax");
    expect(cookies).toContain(`Path=${CALLBACK_PATH}`);
  });
});

describe("the callback", () => {
  test("creates the mailbox of the user and stores the refresh token", async () => {
    const user = mailAdmin();

    const callback = await mail.connectViaOauth(user, "owner@acme.test");

    expect(callback.status).toBe(200);
    const accountId = await accountIdOf(callback);
    expect(await mail.accountRow(accountId)).toMatchObject({
      provider: OAUTH_PROVIDER_KEY,
      ownerUserId: user.id,
      displayName: "",
    });
    const key = inboundCredentialSecretKey(accountId);
    const stored = await mail.secrets().get(user.tenantId, key);
    expect(stored?.reveal()).toBe("refresh-token-abc");
  });

  test("is refused without or with a tampered state", async () => {
    expect((await mail.getCallback({})).status).toBe(400);
    expect(
      await outcomeOf(await mail.getCallback({ code: "ok", state: "not.a.valid.state" })),
    ).toBe("400 invalid_state");
  });

  test("is refused in a browser that did not start this sign-in", async () => {
    const admin = mailAdmin();
    const address = "inbox@acme.test";
    const started = await mail.getConnect(connectQuery("shared", address), admin);
    const other = await mail.getConnect(connectQuery("shared", "other@acme.test"), admin);
    const callback = { code: address, state: stateFrom(started) };

    for (const cookie of ["", bindingCookieFrom(other)]) {
      expect(await outcomeOf(await mail.getCallback(callback, cookie))).toBe(
        "403 state_browser_mismatch",
      );
    }
    expect((await mail.listedAccounts(admin)).size).toBe(0);
    expect((await mail.getCallback(callback, bindingCookieFrom(started))).status).toBe(200);
  });

  test("is refused for an address that is already connected", async () => {
    const user = mailAdmin();
    expect((await mail.connectViaOauth(user, "twice@acme.test")).status).toBe(200);

    expect(await refusalOf(await mail.connectViaOauth(user, "twice@acme.test"))).toEqual([
      "409 address_already_connected",
      expect.stringContaining("already connected"),
    ]);
  });

  test.each([
    ["fail-exchange", "502 token_exchange_failed"],
    ["no-refresh", "502 no_refresh_token"],
  ])("answers the provider's %s with %s", async (signedInAs, outcome) => {
    const failed = await mail.connectViaOauth(mailAdmin(), "inbox@acme.test", {
      scope: "shared",
      signedInAs,
    });
    expect(await outcomeOf(failed)).toBe(outcome);
  });
});

describe("the owner re-arms a personal mailbox", () => {
  test("after a disconnect, by signing in again, and keeps the account", async () => {
    const owner = mailUser();
    const admin = colleagueOf(owner, ["TenantAdmin", "SystemAdmin"]);
    const accountId = await accountIdOf(await mail.connectViaOauth(owner, "owner@acme.test"));
    await mail.disconnect(admin, accountId);

    expect(await wayBackOf(owner, accountId)).toBe(MailAccountReactivationPaths.oauthFlow);
    expect(await wayBackOf(admin, accountId)).toBeNull();

    // When the new token cannot be stored, the mailbox stays off and says so.
    mail.setSecretWritesDown(true);
    expect(await refusalOf(await mail.connectViaOauth(owner, "owner@acme.test"))).toEqual([
      "502 credential_store_failed",
      expect.stringContaining("could not be saved"),
    ]);
    expect(await statusOf(accountId)).toBe("disconnected");

    mail.setSecretWritesDown(false);
    const again = await mail.connectViaOauth(owner, "owner@acme.test");
    expect(again.status).toBe(200);
    expect(await accountIdOf(again)).toBe(accountId);
    expect(await statusOf(accountId)).toBe("active");
    expect(await wayBackOf(owner, accountId)).toBeNull();
  });

  test("after a sign-in error, by signing in again", async () => {
    const owner = mailUser();
    const accountId = await accountIdOf(await mail.connectViaOauth(owner, "owner@acme.test"));
    await mail.updateAsSystem(owner, { accountId, status: "auth_error" });
    expect(await wayBackOf(owner, accountId)).toBe(MailAccountReactivationPaths.oauthFlow);

    const again = await mail.connectViaOauth(owner, "owner@acme.test");

    expect(await accountIdOf(again)).toBe(accountId);
    expect(await statusOf(accountId)).toBe("active");
  });

  test("alone: another user neither sees it nor takes it over", async () => {
    const owner = mailUser();
    const stranger = colleagueOf(owner, ["User"]);
    const accountId = await accountIdOf(await mail.connectViaOauth(owner, "owner@acme.test"));
    await mail.disconnect(colleagueOf(owner), accountId);

    expect((await mail.listedAccounts(owner)).has(accountId)).toBe(true);
    expect((await mail.listedAccounts(stranger)).has(accountId)).toBe(false);
    expect((await mail.connectViaOauth(stranger, "owner@acme.test")).status).toBe(409);
    expect(await outcomeOf(await mail.reactivate(stranger, accountId))).toBe(
      "403 not_mailbox_owner",
    );
    expect(await statusOf(accountId)).toBe("disconnected");
  });
});

describe("the account that signs in", () => {
  test("must be the personal mailbox, so no one claims a foreign address", async () => {
    const stranger = mailUser();
    const victim = colleagueOf(stranger, ["User"]);
    const admin = colleagueOf(stranger);

    const claim = await mail.connectViaOauth(stranger, "victim@acme.test", {
      signedInAs: "stranger@acme.test",
    });

    expect(await refusalOf(claim)).toEqual([
      "403 mailbox_address_mismatch",
      expect.stringContaining("victim@acme.test"),
    ]);
    expect((await mail.listedAccounts(admin)).size).toBe(0);
    // The victim's own sign-in works, in any case.
    const own = await mail.connectViaOauth(victim, "victim@acme.test", {
      signedInAs: "Victim@ACME.test",
    });
    expect(own.status).toBe(200);
    expect((await mail.listedAccounts(admin)).size).toBe(1);
  });

  test("may be an admin's own for a shared mailbox, as for delegated access", async () => {
    const callback = await mail.connectViaOauth(mailAdmin(), "team@acme.test", {
      scope: "shared",
      signedInAs: "admin@acme.test",
    });

    expect(callback.status).toBe(200);
    expect(await statusOf(await accountIdOf(callback))).toBe("active");
  });
});

describe("without a secrets context", () => {
  const bare = mailStackForSuite({ withoutSecrets: true });

  test("the callback fails and leaves no orphan mailbox", async () => {
    const admin = mailAdmin();

    const callback = await bare.connectViaOauth(admin, "inbox@acme.test", { scope: "shared" });

    expect(await outcomeOf(callback)).toBe("500 secrets_context_missing");
    expect((await bare.listedAccounts(admin)).size).toBe(0);
  });
});
