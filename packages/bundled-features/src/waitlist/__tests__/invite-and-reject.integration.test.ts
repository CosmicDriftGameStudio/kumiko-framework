import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { parseRoles } from "@cosmicdrift/kumiko-framework/utils";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { PASSWORD } from "../../__tests__/account-stage.ts";
import { answerOf, mailsTo } from "../../auth-email-password/__tests__/auth-stage.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { tenantInvitationsTable } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { userTable } from "../../user/index.ts";
import { WaitlistHandlers } from "../web/constants.ts";
import { NO_IP_LIMIT, operator, waitlistStage } from "./waitlist-stage.ts";

registerMailTranslations("de", localeDeBundle);

const { reject } = WaitlistHandlers;
const NOT_INVITABLE = "422 waitlist_not_invitable";
const DEAD_LINK = "422 invalid_invite_token";
const NOT_REJECTABLE = "422 waitlist_not_rejectable";

describe("the operator", () => {
  const stage = waitlistStage();
  const { stack, sentMails, entries, submit, submitted, invited, joined, invite, outcome } = stage;
  const { acceptAsNewUser, mailedToken, mailCount } = stage;
  const invitations = () => selectMany(stack.db, tenantInvitationsTable, {});

  test("invites into a new tenant; a second invitation replaces the first link", async () => {
    const email = "invitee@example.com";
    const { id, tenantId, token } = await invited(email, { company: "Invitee GmbH" });
    const invitedEntry = {
      id,
      status: "invited",
      linkedTenantId: tenantId,
      invitedBy: operator.id,
    };
    expect(await entries()).toMatchObject([invitedEntry]);

    expect((await invite(id)).tenantId).toBe(tenantId);
    const tenants = await selectMany(stack.db, tenantTable, {});
    expect(tenants).toMatchObject([{ id: tenantId, name: "Invitee GmbH" }]);
    expect(await invitations()).toMatchObject([{ status: "pending" }]);
    expect(await acceptAsNewUser(token)).toBe(DEAD_LINK);

    expect(await acceptAsNewUser(mailedToken(email))).toBe("200");
    expect(await answerOf(await stage.login(email, PASSWORD))).toBe("200");
    const users = await selectMany(stack.db, userTable, {});
    expect(users.map((user) => [user["email"], parseRoles(user["roles"])])).toEqual([[email, []]]);
  });

  test("invites twice at once into a single tenant with a single invitation", async () => {
    const id = await submitted("double-click@example.com");
    const [first, second] = await Promise.all([invite(id), invite(id)]);

    expect(second.tenantId).toBe(first.tenantId);
    expect(await selectMany(stack.db, tenantTable, {})).toHaveLength(1);
    expect(await invitations()).toHaveLength(1);
  });

  test("invites in the language of the entry, not in that of the own request", async () => {
    await invited("locale-de@example.com", { locale: "de" });
    const mail = mailsTo(sentMails, "locale-de@example.com").at(-1);
    expect(mail?.subject).toContain("Einladung zum Arbeitsbereich");
  });

  test("cannot invite a rejected entry; submitting that address again is a new entry", async () => {
    const id = await submitted("rejected@example.com");
    expect(await outcome(reject, { id })).toBe("200");
    expect(await entries()).toMatchObject([{ status: "rejected" }]);

    expect(await outcome(WaitlistHandlers.invite, { id })).toBe(NOT_INVITABLE);
    await submit("rejected@example.com");
    const statuses = (await entries()).map((entry) => entry["status"]);
    expect(statuses.sort()).toEqual(["pending", "rejected"]);
  });

  test("cancels the invitation and its mailed link by rejecting an invited entry", async () => {
    const { id, token } = await invited("revoked@example.com");
    expect(await outcome(reject, { id })).toBe("200");

    expect(await invitations()).toMatchObject([{ status: "cancelled" }]);
    expect(await acceptAsNewUser(token)).toBe(DEAD_LINK);
    expect(await selectMany(stack.db, userTable, {})).toEqual([]);
  });

  /** Rejecting stays refused after a refused invitation too. */
  async function decideAgain(id: string): Promise<string[]> {
    const invitedAgain = WaitlistHandlers.invite;
    return [
      await outcome(reject, { id }),
      await outcome(invitedAgain, { id }),
      await outcome(reject, { id }),
    ];
  }
  const ALL_REFUSED = [NOT_REJECTABLE, NOT_INVITABLE, NOT_REJECTABLE];

  test("can neither invite nor reject who accepted, and the entry stays invited", async () => {
    const email = "accepted@example.com";
    const { id } = await joined(email);
    const mailsBefore = mailCount(email);

    expect(await decideAgain(id)).toEqual(ALL_REFUSED);
    expect(await invitations()).toMatchObject([{ status: "accepted" }]);
    expect(mailCount(email)).toBe(mailsBefore);
    await stack.eventDispatcher?.runOnce();
    expect(await entries()).toMatchObject([{ status: "invited", provisionedAt: null }]);
  });

  test("cannot invite or reject a member whose invitation was reset to pending", async () => {
    const email = "admin-reinvite@example.com";
    const { id, tenantId } = await joined(email);
    const tenantAdmin: SessionUser = { id: operator.id, tenantId, roles: ["TenantAdmin"] };
    await stack.http.writeOk(AuthHandlers.inviteCreate, { email, role: "Editor" }, tenantAdmin);
    const adminToken = mailedToken(email);
    const mailsBefore = mailCount(email);

    expect(await decideAgain(id)).toEqual(ALL_REFUSED);
    expect(await invitations()).toMatchObject([{ status: "pending", role: "Editor" }]);
    expect(mailCount(email)).toBe(mailsBefore);
    expect(mailedToken(email)).toBe(adminToken);
    expect(await selectMany(stack.db, tenantMembershipsTable, { tenantId })).toHaveLength(1);
    expect(await entries()).toMatchObject([{ status: "invited" }]);
  });
});

type Stage = ReturnType<typeof waitlistStage>;
async function expectProvisioned({ stack, entries }: Stage, email: string): Promise<void> {
  await waitFor(async () => {
    await stack.eventDispatcher?.runOnce();
    const entry = (await entries()).find((row) => row["email"] === email);
    expect(entry?.["status"]).toBe("provisioned");
  });
}

describe("with linkOnSignup", () => {
  const stage = waitlistStage({ linkOnSignup: true });
  const { stack, entries, post, invited, joined } = stage;

  test("accepting the invitation as first tenant admin provisions the entry", async () => {
    const { tenantId } = await joined("linked@example.com");
    await expectProvisioned(stage, "linked@example.com");
    const provisionedAt = expect.anything();
    expect(await entries()).toMatchObject([{ linkedTenantId: tenantId, provisionedAt }]);
  });

  test("an open signup of an invited address links the entry to the new tenant", async () => {
    const email = "open-signup@example.com";
    const { tenantId: invitedTenantId } = await invited(email);
    const token = await stage.signupToken(email);
    expect(await answerOf(await post("signup-confirm", { token, password: PASSWORD }))).toBe("200");
    await expectProvisioned(stage, email);

    const [membership] = await selectMany(stack.db, tenantMembershipsTable, {});
    expect(membership?.["tenantId"]).not.toBe(invitedTenantId);
    expect(await entries()).toMatchObject([{ linkedTenantId: membership?.["tenantId"] }]);
  });
});

describe("with linkOnSignup and one shared tenant", () => {
  const tenantId = testTenantId(77);
  const stage = waitlistStage({
    linkOnSignup: true,
    rateLimit: NO_IP_LIMIT,
    invite: { mode: "shared-tenant", tenantId, role: "TenantAdmin" },
  });
  const { stack, entries, joined } = stage;

  test("only the first member is provisioned; a later tenant admin stays invited", async () => {
    const shared = { id: tenantId, key: "shared-waitlist", name: "Shared" };
    await stack.http.writeOk(TenantHandlers.create, shared, operator);

    expect((await joined("first@example.com")).tenantId).toBe(tenantId);
    await expectProvisioned(stage, "first@example.com");

    expect((await joined("later@example.com")).tenantId).toBe(tenantId);
    await stack.eventDispatcher?.runOnce();
    const statuses = (await entries()).map((entry) => [entry["email"], entry["status"]]);
    expect(Object.fromEntries(statuses)).toEqual({
      "first@example.com": "provisioned",
      "later@example.com": "invited",
    });
  });
});
