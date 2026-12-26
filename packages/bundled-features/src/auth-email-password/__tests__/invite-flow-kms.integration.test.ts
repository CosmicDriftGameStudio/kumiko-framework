// Login and invitations with subject keys and a blind index: addresses are stored as ciphertext,
// so each lookup goes through email_bidx and each comparison has to decrypt.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { configureBlindIndexKey, isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import {
  asRawClient,
  createTenantDb,
  type EntityTableMeta,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  resetBlindIndexKeyForTests,
  subjectKeysForEachTest,
} from "@cosmicdrift/kumiko-testing/helpers";
import { type Account, PASSWORD } from "../../__tests__/account-stage.ts";
import { decryptStoredPii } from "../../shared/index.ts";
import { TenantHandlers } from "../../tenant/index.ts";
import { INVITATION_STATUS, tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { userTable } from "../../user/schema/user.ts";
import {
  tenantInvitationDeleteHook,
  tenantInvitationExportHook,
} from "../../user-data-rights-defaults/index.ts";
import { AuthErrors, AuthHandlers } from "../web/constants.ts";
import { answerOf, authStackForSuite, INVITE, unusedEmail } from "./auth-stage.ts";

const { stack, post, login, signIn, inviteToken, acceptInvitation, accountInNewTenant } =
  authStackForSuite({ mails: true, auth: { invite: INVITE } });

subjectKeysForEachTest();
beforeEach(() => configureBlindIndexKey(Buffer.alloc(32, 7).toString("base64")));
afterEach(() => resetBlindIndexKeyForTests());

const adminAndInvitee = async () => ({
  admin: await accountInNewTenant({ roles: ["Admin"] }),
  invitee: await accountInNewTenant(),
});
const invitationsTo = (email: string) => selectMany(stack.db, tenantInvitationsTable, { email });

async function storedRow(table: EntityTableMeta, column: "id" | "tenant_id", value: string) {
  const [row] = await asRawClient(stack.db).unsafe<Record<string, unknown>>(
    `SELECT * FROM "${table.tableName}" WHERE ${column} = $1`,
    [value],
  );
  if (!row) throw new Error(`no row in ${table.tableName} with ${column} ${value}`);
  return row;
}
const storedInvitationOf = ({ tenantId }: SessionUser) =>
  storedRow(tenantInvitationsTable, "tenant_id", tenantId);

const requestOf = ({ id: userId }: Account, { tenantId }: SessionUser) => ({
  db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
  registry: stack.registry,
  tenantId,
  userId,
});

describe("with encrypted addresses", () => {
  test("a user is stored as ciphertext with a blind index, and can sign in", async () => {
    const user = await accountInNewTenant();
    const row = await storedRow(userTable, "id", user.id);
    expect(isPiiCiphertext(row["email"])).toBe(true);
    expect(String(row["email_bidx"])).toStartWith("kumiko-bidx:v1:");
    await signIn(user);
  });

  test("a signed-in user accepts: two ciphertexts of one address match", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const token = await inviteToken(admin, invitee.email, "Editor");
    expect(await invitationsTo(invitee.email)).toHaveLength(1);
    expect(await stack.http.writeOk(AuthHandlers.inviteAccept, { token }, invitee)).toMatchObject({
      tenantId: admin.tenantId,
      alreadyMember: false,
    });
  });

  test("an invitee accepts with a login", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const { id: userId, email } = invitee;
    const token = await inviteToken(admin, email, "Editor");
    const response = await post("invite-accept-with-login", { token, email, password: PASSWORD });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ isSuccess: true, tenantId: admin.tenantId });
    expect(await selectMany(stack.db, tenantMembershipsTable, { userId })).toHaveLength(2);
  });

  test("a new user registers with the address decrypted from the invitation", async () => {
    const { admin } = await adminAndInvitee();
    const email = unusedEmail();
    const token = await inviteToken(admin, email, "Admin");

    const response = await post("invite-signup-complete", { token, password: PASSWORD });

    expect(response.status).toBe(200);
    const { isSuccess, user } = await response.json();
    expect(isSuccess).toBe(true);
    // Encrypted for the user, not copied from the invitation; the name comes from the plain text.
    const row = await storedRow(userTable, "id", user.id);
    expect(isPiiCiphertext(row["email"])).toBe(true);
    expect(String(row["email"])).toContain(user.id);
    expect(isPiiCiphertext(row["display_name"])).toBe(true);
    const displayName = await decryptStoredPii(String(row["display_name"]), "displayName", "test");
    expect(displayName).toBe(email.replace("@example.com", ""));
    expect(await answerOf(await login(email))).toBe("200");
  });

  test("a removed member cannot come back with an older invitation", async () => {
    const { admin, invitee } = await adminAndInvitee();
    const { tenantId } = admin;
    const membership = { userId: invitee.id, tenantId };
    await seedTenantMembership(stack.db, { ...membership, roles: ["Editor"] });
    const token = await inviteToken(admin, invitee.email, "Admin");
    const systemAdmin = { id: "system-admin", tenantId, roles: ["SystemAdmin"] };
    await stack.http.writeOk(TenantHandlers.removeMember, membership, systemAdmin);

    const answer = await answerOf(await acceptInvitation(invitee, token));
    expect(answer).toBe(`422 ${AuthErrors.invalidInviteToken}`);
    expect(await invitationsTo(invitee.email)).toEqual([
      expect.objectContaining({ status: INVITATION_STATUS.cancelled }),
    ]);
  });

  test("the invitation page names the inviter until they are forgotten", async () => {
    const { admin } = await adminAndInvitee();
    const token = await inviteToken(admin, unusedEmail(), "Editor");
    expect(isPiiCiphertext((await storedInvitationOf(admin))["invited_by"])).toBe(true);
    const lookUp = async () => (await post("invite-info", { token })).json();
    expect(await lookUp()).toMatchObject({ role: "Editor", inviterName: "Max Member" });

    await tenantInvitationDeleteHook(requestOf(admin, admin), "delete");
    const anonymized = await lookUp();
    expect(anonymized).toMatchObject({ role: "Editor" });
    expect(anonymized).not.toHaveProperty("inviterName");
  });

  test("the list of invitations is readable", async () => {
    const { admin } = await adminAndInvitee();
    const email = unusedEmail();
    await inviteToken(admin, email, "Editor");
    expect(await stack.http.queryOk<object[]>("tenant:query:invitations", {}, admin)).toEqual([
      expect.objectContaining({ email, invitedBy: admin.id }),
    ]);
  });
});

describe("data rights over encrypted invitations", () => {
  test("the export of the invitee has the address in plain text", async () => {
    const { admin, invitee } = await adminAndInvitee();
    await inviteToken(admin, invitee.email, "Editor");
    expect(isPiiCiphertext((await storedInvitationOf(admin))["email"])).toBe(true);

    expect(await tenantInvitationExportHook(requestOf(invitee, admin))).toMatchObject({
      entity: "tenant-invitation",
      rows: [{ email: invitee.email }],
    });
  });

  // invitedBy has no blind index: an equality filter on it finds nothing, so the hook decrypts.
  test("forgetting the inviter anonymizes invitedBy and keeps the invitation", async () => {
    const { admin } = await adminAndInvitee();
    await inviteToken(admin, unusedEmail(), "Editor");
    expect(isPiiCiphertext((await storedInvitationOf(admin))["invited_by"])).toBe(true);

    await tenantInvitationDeleteHook(requestOf(admin, admin), "delete");

    const row = await storedInvitationOf(admin);
    expect(isPiiCiphertext(row["email"])).toBe(true);
    expect(isPiiCiphertext(row["invited_by"])).toBe(true);
    const invitedBy = await decryptStoredPii(String(row["invited_by"]), "invitedBy", "test");
    expect(invitedBy).toBe("anonymized");
  });
});
