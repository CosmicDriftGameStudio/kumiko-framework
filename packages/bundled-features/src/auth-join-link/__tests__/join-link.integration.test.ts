// The open invite link: one link for everyone, a request without an account, and an
// administrator who lets people in through an ordinary invitation.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  resetBlindIndexKeyForTests,
  subjectKeysForEachTest,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  PASSWORD,
  postAnonymously,
  storedAccount,
  storedTenant,
} from "../../__tests__/account-stage.ts";
import {
  answerOf,
  authStackForSuite,
  INVITE,
  mailsTo,
  unusedEmail,
} from "../../auth-email-password/__tests__/auth-stage.ts";
import { AuthErrors, AuthHandlers, AuthQueries } from "../../auth-email-password/web/constants.ts";
import { decryptStoredPii } from "../../shared/index.ts";
import { TenantQueries } from "../../tenant/index.ts";
import { tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { userTable } from "../../user/schema/user.ts";
import { createAuthJoinLinkFeature } from "../feature.ts";
import type { JoinLinkData } from "../handlers/join-link.query.ts";
import { joinRequestExecutor, joinRequestsTable } from "../join-link.ts";

let inviterMayAssign = true;

const { stack, post, sentMails, mailedToken, accountInNewTenant } = authStackForSuite({
  mails: true,
  delivery: { tenantUserIdsQuery: TenantQueries.resolveUserIds },
  auth: { invite: { ...INVITE, canAssignRole: () => inviterMayAssign } },
  features: [createAuthJoinLinkFeature({ hmacSecret: "join-link-test-secret-0123456789abcdef" })],
  anonymousAccess: {},
  jobs: { consumerLane: "worker" },
});

// Pending notice jobs must run while the subject keys of their test still exist.
afterEach(() => stack.drainJobs());
subjectKeysForEachTest();
beforeEach(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterEach(() => resetBlindIndexKeyForTests());

const admin = () => accountInNewTenant({ roles: ["Admin"] });
const linkData = (user: SessionUser) =>
  stack.http.queryOk<JoinLinkData>(AuthQueries.joinLink, {}, user);

async function newLink(user: SessionUser): Promise<string> {
  await stack.http.writeOk(AuthHandlers.joinLinkCreate, {}, user);
  const { link } = await linkData(user);
  if (!link) throw new Error("no link after creating one");
  return link.token;
}

const info = (token: string) =>
  postAnonymously(stack, "/api/query", { type: AuthQueries.joinInfo, payload: { token } });
const ask = (token: string, email: string, name = "Anna Beispiel") =>
  postAnonymously(stack, "/api/write", {
    type: AuthHandlers.joinRequest,
    payload: { token, name, email },
  });

async function asked(user: SessionUser, token: string, email: string) {
  expect((await ask(token, email)).status).toBe(200);
  const request = (await linkData(user)).requests.find((r) => r.email === email);
  if (!request) throw new Error(`no request of ${email}`);
  return request;
}

const invitationsOf = ({ tenantId }: SessionUser) =>
  selectMany(stack.db, tenantInvitationsTable, { tenantId });
const INVALID_LINK = `422 ${AuthErrors.invalidJoinLink}`;

describe("asking to join", () => {
  test("shows the company, stores the request, and creates neither account nor mail", async () => {
    const boss = await admin();
    const token = await newLink(boss);
    const email = unusedEmail();
    expect((await (await info(token)).json()).data).toEqual({ companyName: "Stored tenant" });

    const request = await asked(boss, token, email);

    expect(request.name).toBe("Anna Beispiel");
    expect(await selectMany(stack.db, userTable, { email })).toHaveLength(0);
    expect(mailsTo(sentMails, email)).toHaveLength(0);
  });

  test("answers a member, a stranger and a repeat the same way", async () => {
    const boss = await admin();
    const token = await newLink(boss);
    const member = await storedAccount(stack, { tenants: [boss.tenantId] });
    const stranger = unusedEmail();

    const answers: string[] = [];
    for (const email of [member.email, stranger, stranger.toUpperCase()]) {
      const response = await ask(token, email);
      answers.push(`${response.status} ${JSON.stringify((await response.json()).data)}`);
    }

    expect(new Set(answers)).toEqual(new Set([`200 {"kind":"requested"}`]));
    expect((await linkData(boss)).requests).toHaveLength(2);
  });

  test("two taps at once both count as requested and store one request", async () => {
    const boss = await admin();
    const token = await newLink(boss);
    const email = unusedEmail();

    const responses = await Promise.all([ask(token, email), ask(token, email)]);

    for (const response of responses) {
      expect((await response.json()).data).toEqual({ kind: "requested" });
    }
    expect((await linkData(boss)).requests).toHaveLength(1);
  });

  test("a full list is said out loud, alike for a known and an unknown address", async () => {
    const boss = await admin();
    const token = await newLink(boss);
    const known = unusedEmail();
    const db = createTenantDb({ db: stack.db, tenantId: boss.tenantId, mode: "tenant" });
    for (let i = 0; i < 200; i++) {
      const email = i === 0 ? known : unusedEmail();
      const created = await joinRequestExecutor.create(
        { name: "Seeded", email, announces: false },
        createSystemUser(boss.tenantId),
        db,
      );
      expect(created.isSuccess).toBe(true);
    }

    for (const email of [known, unusedEmail()]) {
      expect(await answerOf(await ask(token, email))).toBe(`422 ${AuthErrors.joinRequestsFull}`);
    }
    expect((await linkData(boss)).requests).toHaveLength(200);
  });

  test("another role keeps the shared link working", async () => {
    const boss = await admin();
    const token = await newLink(boss);

    await stack.http.writeOk(AuthHandlers.joinLinkCreate, { role: "Editor" }, boss);

    expect((await linkData(boss)).link).toEqual({ token, role: "Editor" });
    expect(await answerOf(await info(token))).toBe("200");
  });

  test("a made-up or tampered link is refused", async () => {
    const token = await newLink(await admin());
    for (const bad of ["nonsense", `${token.slice(0, -2)}xx`]) {
      expect(await answerOf(await info(bad))).toBe(INVALID_LINK);
      expect(await answerOf(await ask(bad, unusedEmail()))).toBe(INVALID_LINK);
    }
  });

  test("a switched-off and a replaced link stop working at once", async () => {
    const boss = await admin();
    const first = await newLink(boss);
    const second = await newLink(boss);
    expect(await answerOf(await ask(first, unusedEmail()))).toBe(INVALID_LINK);
    expect(await answerOf(await info(second))).toBe("200");

    await stack.http.writeOk(AuthHandlers.joinLinkDisable, {}, boss);

    expect(await answerOf(await info(second))).toBe(INVALID_LINK);
    expect(await answerOf(await ask(second, unusedEmail()))).toBe(INVALID_LINK);
    expect((await linkData(boss)).link).toBeNull();
  });

  test("the administrators are told once, not once per request", async () => {
    const boss = await admin();
    const token = await newLink(boss);

    await ask(token, unusedEmail(), "Anna Beispiel");
    await stack.drainJobs();
    await ask(token, unusedEmail(), "Bert Beispiel");
    await stack.drainJobs();

    expect(sentMails.map((mail) => mail.subject)).toEqual(["New request to join"]);
    expect(sentMails[0]?.text).toContain("Anna Beispiel");
  });

  test("a request left open for a day does not silence the next one", async () => {
    const boss = await admin();
    const token = await newLink(boss);
    const { id } = await asked(boss, token, unusedEmail());
    await stack.drainJobs();
    const insertedAt = Temporal.Now.instant().subtract({ hours: 25 });
    const backdated = { projectionOnly: "test backdates the insertion time" };
    await updateRows(stack.db, joinRequestsTable, { insertedAt }, { id }, backdated);

    await ask(token, unusedEmail(), "Bert Beispiel");
    await stack.drainJobs();

    expect(sentMails.map((mail) => mail.text?.includes("Bert Beispiel"))).toEqual([false, true]);
  });
});

describe("letting people in", () => {
  test("two taps at once send one invitation, which leads to a membership", async () => {
    const boss = await admin();
    const email = unusedEmail();
    const { id } = await asked(boss, await newLink(boss), email);
    const admit = () => stack.http.write(AuthHandlers.joinRequestAdmit, { id }, boss);

    const taps = await Promise.all([admit(), admit()]);

    expect(taps.map((r) => r.status).filter((status) => status === 200)).toHaveLength(1);
    expect(await invitationsOf(boss)).toHaveLength(1);
    expect(mailsTo(sentMails, email)).toHaveLength(1);
    expect((await linkData(boss)).requests).toHaveLength(0);

    const accepted = await post("invite-signup-complete", {
      token: mailedToken(email),
      password: "join-link-password-1234",
    });
    expect(accepted.status).toBe(200);
    const [user] = await selectMany<{ id: string }>(stack.db, userTable, { email });
    expect(
      await selectMany(stack.db, tenantMembershipsTable, {
        userId: user?.id,
        tenantId: boss.tenantId,
      }),
    ).toHaveLength(1);
  });

  const displayNameOf = async (email: string) => {
    const [user] = await selectMany<{ displayName: string }>(stack.db, userTable, { email });
    return user && (await decryptStoredPii(user.displayName, "displayName", "test"));
  };

  const admitted = async (boss: SessionUser, email: string) => {
    const { id } = await asked(boss, await newLink(boss), email);
    await stack.http.writeOk(AuthHandlers.joinRequestAdmit, { id }, boss);
    return mailedToken(email);
  };

  test("the account carries the name from the request", async () => {
    const email = unusedEmail();
    const token = await admitted(await admin(), email);

    await post("invite-signup-complete", { token, password: "join-link-password-1234" });

    expect(await displayNameOf(email)).toBe("Anna Beispiel");
  });

  test("a name given while accepting wins over the one from the request", async () => {
    const email = unusedEmail();
    const token = await admitted(await admin(), email);

    await post("invite-signup-complete", {
      token,
      password: "join-link-password-1234",
      name: "Anni B.",
    });

    expect(await displayNameOf(email)).toBe("Anni B.");
  });

  test("a resent invitation without a name keeps the name", async () => {
    const boss = await admin();
    const email = unusedEmail();
    await admitted(boss, email);
    await stack.http.writeOk(AuthHandlers.inviteCreate, { email, role: "User" }, boss);

    await post("invite-signup-complete", {
      token: mailedToken(email),
      password: "join-link-password-1234",
    });

    expect(await displayNameOf(email)).toBe("Anna Beispiel");
  });

  test("an existing account keeps its own name", async () => {
    const boss = await admin();
    const invitee = await storedAccount(stack, {
      tenants: [await storedTenant(stack, "Elsewhere")],
    });
    const before = await displayNameOf(invitee.email);
    const token = await admitted(boss, invitee.email);

    const accepted = await post("invite-accept-with-login", {
      token,
      email: invitee.email,
      password: PASSWORD,
    });

    expect(accepted.status).toBe(200);
    expect(await displayNameOf(invitee.email)).toBe(before);
  });

  test("a request stays when the invitation is refused", async () => {
    const boss = await admin();
    const email = unusedEmail();
    const { id } = await asked(boss, await newLink(boss), email);

    inviterMayAssign = false;
    try {
      const refused = await stack.http.write(AuthHandlers.joinRequestAdmit, { id }, boss);
      expect(refused.status).toBeGreaterThanOrEqual(400);
    } finally {
      inviterMayAssign = true;
    }

    expect((await linkData(boss)).requests.map((request) => request.id)).toEqual([id]);
    expect(mailsTo(sentMails, email)).toHaveLength(0);
    const admitted = await stack.http.writeOk(AuthHandlers.joinRequestAdmit, { id }, boss);
    expect(mailsTo(sentMails, email)).toHaveLength(1);
    // The id the member list uses for the new row, so it is shown without a "1 new" click.
    const [invitation] = await invitationsOf(boss);
    expect(admitted).toEqual({ kind: "invited", invitationId: invitation?.["id"] });
  });

  test("a role named while letting in wins over the link's, except an administrator's", async () => {
    const boss = await admin();
    const email = unusedEmail();
    const { id } = await asked(boss, await newLink(boss), email);
    const admit = (role: string) =>
      stack.http.write(AuthHandlers.joinRequestAdmit, { id, role }, boss);

    expect((await admit("Admin")).status).toBe(422);
    expect((await linkData(boss)).requests).toHaveLength(1);
    expect((await admit("Editor")).status).toBe(200);
    expect((await invitationsOf(boss)).map((invitation) => invitation["role"])).toEqual(["Editor"]);
  });

  test("declining is silent", async () => {
    const boss = await admin();
    const email = unusedEmail();
    const { id } = await asked(boss, await newLink(boss), email);

    await stack.http.writeOk(AuthHandlers.joinRequestDecline, { id }, boss);

    expect((await linkData(boss)).requests).toHaveLength(0);
    expect(await invitationsOf(boss)).toHaveLength(0);
    expect(mailsTo(sentMails, email)).toHaveLength(0);
  });

  test("someone who already belongs is not invited again", async () => {
    const boss = await admin();
    const member = await storedAccount(stack, { tenants: [boss.tenantId] });
    const { id } = await asked(boss, await newLink(boss), member.email);

    const done = await stack.http.writeOk(AuthHandlers.joinRequestAdmit, { id }, boss);

    expect(done).toEqual({ kind: "already-member" });
    expect(await invitationsOf(boss)).toHaveLength(0);
  });

  test("another company sees and moves nothing", async () => {
    const boss = await admin();
    const other = await accountInNewTenant({
      roles: ["Admin"],
      tenants: [await storedTenant(stack, "Other")],
    });
    const { id } = await asked(boss, await newLink(boss), unusedEmail());

    expect((await linkData(other)).requests).toHaveLength(0);
    for (const type of [AuthHandlers.joinRequestAdmit, AuthHandlers.joinRequestDecline]) {
      expect((await stack.http.write(type, { id }, other)).status).toBe(404);
    }
    expect((await linkData(boss)).requests).toHaveLength(1);
  });

  test("the link never carries administrator rights", async () => {
    const boss = await admin();
    for (const role of ["Admin", "TenantAdmin"]) {
      const refused = await stack.http.write(AuthHandlers.joinLinkCreate, { role }, boss);
      expect(await answerOf(refused)).toBe(`422 ${AuthErrors.joinLinkAdminRole}`);
    }
    for (const role of ["SystemAdmin", "system", "all", "anonymous"]) {
      const refused = await stack.http.write(AuthHandlers.joinLinkCreate, { role }, boss);
      expect(refused.status).toBeGreaterThanOrEqual(400);
    }
    await newLink(boss);
    expect((await linkData(boss)).link?.role).not.toContain("Admin");
  });

  test("only administrators see or touch the link and the requests", async () => {
    const boss = await admin();
    const { id } = await asked(boss, await newLink(boss), unusedEmail());
    const member = await storedAccount(stack, { tenants: [boss.tenantId] });

    const query = await stack.http.query(AuthQueries.joinLink, {}, member);
    expect(query.status).toBe(403);
    for (const [type, payload] of [
      [AuthHandlers.joinLinkCreate, {}],
      [AuthHandlers.joinLinkDisable, {}],
      [AuthHandlers.joinRequestAdmit, { id }],
      [AuthHandlers.joinRequestDecline, { id }],
    ] as const) {
      expect((await stack.http.write(type, payload, member)).status).toBe(403);
    }
    expect((await linkData(boss)).requests).toHaveLength(1);
  });
});
