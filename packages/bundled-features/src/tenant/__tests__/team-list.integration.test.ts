// tenant:query:team:list, the one list of members and pending invitations, and how long an
// invitation is kept.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { configureBlindIndexKey } from "@cosmicdrift/kumiko-framework/crypto";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  resetBlindIndexKeyForTests,
  resetPiiSubjectKmsForTests,
  subjectKeysForEachTest,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createDataRetentionFeature } from "../../data-retention/feature.ts";
import { runRetentionCleanup } from "../../data-retention/index.ts";
import { USER_STATUS, userTable } from "../../user/schema/user.ts";
import { tenantInvitationsTable } from "../invitation-table.ts";
import { tenantMembershipsTable } from "../membership-table.ts";
import { TenantHandlers, TenantQueries } from "../web/constants.ts";
import { ago, encryptFromNowOn, invitingApp } from "./tenant-suite.ts";

const app = invitingApp([createDataRetentionFeature()]);
const { stack, invite } = app;

type TeamRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string | null;
  readonly email: string | null;
  readonly displayName: string | null;
  readonly roles: readonly string[];
  readonly status: "active" | "pending";
  readonly userStatus: string | null;
  readonly createdAt: string;
  readonly lastSeenAt: string | null;
};

const teamOf = (user: SessionUser, payload: object = {}) =>
  stack.http.queryOk<{ rows: readonly TeamRow[]; total?: number }>(
    TenantQueries.teamList,
    payload,
    user,
  );
const inTheField = (field: string, op: string, value: unknown) => ({
  filters: [{ field, op, value }],
});

describe("members and pending invitations in one list", () => {
  // The mailboxes are unique per test, seeded users keep theirs for the whole file.
  let mailbox: (name: string) => string;
  let admin: SessionUser;
  beforeEach(async () => {
    const domain = `${crypto.randomUUID()}.example.com`;
    mailbox = (name) => `${name}@${domain}`;
    admin = await app.newAdmin({ email: mailbox("admin") });
  });

  const member = (name: string) =>
    app.newMember(admin.tenantId, ["User"], { email: mailbox(name) });
  const rowOf = async (name: string) =>
    (await teamOf(admin)).rows.find(({ email }) => email === mailbox(name));
  const emails = async (payload: object) =>
    (await teamOf(admin, payload)).rows.map(({ email }) => email);

  test("each row has its status, its roles and the account status of the member", async () => {
    await member("member");
    const restricted = await member("restricted");
    await updateRows(
      stack.db,
      userTable,
      { status: USER_STATUS.Restricted },
      { id: restricted.id },
      { projectionOnly: "the account status is privileged and only system handlers write it" },
    );
    await invite(admin, mailbox("invitee"), "Editor");

    const { rows } = await teamOf(admin, { sort: "email", sortDirection: "asc" });
    const active = { status: "active", userStatus: "active" };
    expect(rows).toMatchObject([
      { ...active, email: mailbox("admin"), userId: admin.id, roles: ["TenantAdmin"] },
      { email: mailbox("invitee"), roles: ["Editor"], status: "pending", userStatus: null },
      { ...active, email: mailbox("member"), roles: ["User"] },
      { ...active, email: mailbox("restricted"), userStatus: "restricted" },
    ]);
    expect(rows).toHaveLength(4);
    expect(rows.map(({ tenantId }) => tenantId)).toEqual(Array(4).fill(admin.tenantId));
  });

  test("createdAt is when the row was stored, not when it was queried", async () => {
    const { id: userId } = await member("member");
    await invite(admin, mailbox("invitee"));
    const memberAt = Temporal.Instant.from("2021-03-04T05:06:07Z");
    const invitedAt = Temporal.Instant.from("2022-04-05T06:07:08Z");
    const backdated = { projectionOnly: "test backdates the insertion time" };
    const { db } = stack;
    await updateRows(db, tenantMembershipsTable, { insertedAt: memberAt }, { userId }, backdated);
    const invitation = { tenantId: admin.tenantId };
    await updateRows(db, tenantInvitationsTable, { insertedAt: invitedAt }, invitation, backdated);

    const storedAt = async (name: string) =>
      Temporal.Instant.from((await rowOf(name))?.createdAt ?? "").toString();
    expect(await storedAt("member")).toBe(memberAt.toString());
    expect(await storedAt("invitee")).toBe(invitedAt.toString());
  });

  test("the status filter narrows to the matching rows", async () => {
    await member("member");
    await invite(admin, mailbox("invitee-1"));
    await invite(admin, mailbox("invitee-2"));
    const pending = await emails(inTheField("status", "in", ["pending"]));
    expect(pending.sort()).toEqual([mailbox("invitee-1"), mailbox("invitee-2")]);
    const active = await emails(inTheField("status", "in", ["active"]));
    expect(active.sort()).toEqual([mailbox("admin"), mailbox("member")]);
    expect(await emails({})).toHaveLength(4);
  });

  test("the sort direction reverses the rows", async () => {
    for (const name of ["aaa", "mmm", "zzz"]) await member(name);
    const ascending = ["aaa", "admin", "mmm", "zzz"].map(mailbox);
    expect(await emails({ sort: "email", sortDirection: "asc" })).toEqual(ascending);
    expect(await emails({ sort: "email", sortDirection: "desc" })).toEqual(ascending.reverse());
  });

  test("pages run from the members on into the invitations", async () => {
    for (const name of ["member-1", "member-2"]) await member(name);
    for (const name of ["invitee-1", "invitee-2"]) await invite(admin, mailbox(name));
    // Oldest first, so a page of 3 ends exactly where the invitations begin.
    const page = async (offset: number) =>
      (await teamOf(admin, { sort: "createdAt", sortDirection: "asc", limit: 3, offset })).rows;
    const first = await page(0);
    const second = await page(3);
    expect(first.map(({ status }) => status)).toEqual(["active", "active", "active"]);
    expect(second.map(({ status }) => status)).toEqual(["pending", "pending"]);
    expect(new Set([...first, ...second].map(({ id }) => id)).size).toBe(5);
  });

  test.each([
    ["the one session", []],
    ["the newest of several sessions", [ago({ hours: 2 }), null]],
  ])("lastSeenAt comes from %s", async (_name, otherSessions) => {
    const lastSeenAt = ago({ minutes: 5 });
    const seen = await member("seen");
    for (const other of otherSessions) await app.newSession(seen, { lastSeenAt: other });
    await app.newSession(seen, { lastSeenAt });
    const listed = Temporal.Instant.from((await rowOf("seen"))?.lastSeenAt ?? "");
    const drift = Math.abs(listed.epochMilliseconds - lastSeenAt.epochMilliseconds);
    expect(drift).toBeLessThan(1_000);
  });

  test("lastSeenAt is null without a session and for an invitation", async () => {
    await member("unseen");
    await invite(admin, mailbox("invitee"));
    expect(await rowOf("unseen")).toMatchObject({ lastSeenAt: null });
    expect(await rowOf("invitee")).toMatchObject({ lastSeenAt: null });
  });

  test("a cancelled invitation leaves the list", async () => {
    await invite(admin, mailbox("cancel-me"));
    const pending = await rowOf("cancel-me");
    expect(pending?.status).toBe("pending");
    const payload = { invitationId: pending?.id };
    await stack.http.writeOk(TenantHandlers.cancelInvitation, payload, admin);
    expect(await emails({})).toEqual([mailbox("admin")]);
  });
});

describe("with encrypted names", () => {
  let kms: ReturnType<typeof encryptFromNowOn>;
  let admin: SessionUser;
  let zoe: SessionUser;

  beforeEach(async () => {
    // Before the seeds, so the rows are stored encrypted as in production.
    kms = encryptFromNowOn();
    configureBlindIndexKey(randomBytes(32).toString("base64"));
    const tenantId = await app.newTenant();
    admin = { id: crypto.randomUUID(), tenantId, roles: ["TenantAdmin"] };
    const person = (displayName: string) => ({
      displayName,
      email: `${displayName.toLowerCase()}@example.com`,
    });
    zoe = await app.newMember(tenantId, ["User"], person("Zoe"));
    await app.newMember(tenantId, ["User"], person("Anna"));
    expect(await invite(admin, "invitee@example.com")).toBe("200");
  });
  afterEach(() => {
    resetPiiSubjectKmsForTests();
    resetBlindIndexKeyForTests();
  });

  const queryTeam = (payload: object) => teamOf(admin, { ...payload, totalCount: true });
  const names = async (payload: object) =>
    (await queryTeam(payload)).rows.map(({ displayName }) => displayName);
  const oldestFirst = { sort: "createdAt", sortDirection: "asc", limit: 1 };

  test("userId eq returns only that member, no pending invitations", async () => {
    expect((await queryTeam({})).total).toBe(3);
    const { rows, total } = await queryTeam(inTheField("userId", "eq", zoe.id));
    expect(rows.map(({ userId }) => userId)).toEqual([zoe.id]);
    expect(total).toBe(1);
  });

  test("an empty userId list matches nobody", async () => {
    const result = await queryTeam(inTheField("userId", "in", []));
    expect(result).toMatchObject({ rows: [], total: 0 });
    expect(result.rows).toEqual([]);
  });

  test("a page sorted without names still carries the decrypted fields", async () => {
    const first = await queryTeam(oldestFirst);
    const last = await queryTeam({ ...oldestFirst, sortDirection: "desc" });
    expect(first.rows).toMatchObject([
      { email: "zoe@example.com", name: "Zoe", secondaryEmail: "zoe@example.com" },
    ]);
    expect(first.total).toBe(3);
    expect(last.rows).toMatchObject([{ email: "invitee@example.com", displayName: null }]);
  });

  test("decrypts only the people whose names the result needs", async () => {
    const onlyZoe = [{ kind: "user" as const, userId: zoe.id }];
    for (const payload of [oldestFirst, inTheField("userId", "eq", zoe.id)]) {
      kms.requested = [];
      await queryTeam(payload);
      expect(kms.requested).toEqual(onlyZoe);
    }

    kms.requested = [];
    const pending = { sort: "email", ...inTheField("status", "eq", "pending") };
    const { rows } = await queryTeam(pending);
    expect(rows.map(({ email }) => email)).toEqual(["invitee@example.com"]);
    expect(kms.requested).toHaveLength(1);
    expect(kms.requested).not.toEqual(onlyZoe);
  });

  const byName = { sort: "displayName", sortDirection: "asc" };
  const zoByName = { search: "zo", searchFields: ["displayName"] };
  test.each<[string, object, (string | null)[]]>([
    ["sorted by name, nameless last", {}, ["Anna", "Zoe", null]],
    ["descending, nameless still last", { sortDirection: "desc" }, ["Zoe", "Anna", null]],
    ["a search covers email and name", { search: "example" }, ["Anna", "Zoe", null]],
    ["searchFields limits it to the name", { ...zoByName, search: "example" }, []],
    ["searchFields still finds the name", zoByName, ["Zoe"]],
  ])("%s", async (_name, payload, expected) => {
    expect(await names({ ...byName, ...payload })).toEqual(expected);
  });
});

describe("retention", () => {
  const { keyState } = subjectKeysForEachTest();

  test("an invitation stays at 11 months; at 13 the row and the email's key go", async () => {
    const admin = await app.newAdmin();
    const { tenantId } = admin;
    await invite(admin, "retention@example.com");
    const stored = () => app.rowsOf(tenantInvitationsTable, { tenantId });
    const [row] = await stored();
    const subject = { kind: "user", userId: String(row?.["id"]) } as const;
    const sweepAfterMonths = (months: number) =>
      runRetentionCleanup({
        db: stack.db,
        registry: stack.registry,
        tenantId,
        preloadedTenantPreset: null,
        now: Temporal.Now.instant().add({ hours: months * 30 * 24 }),
      });
    expect(await keyState(subject)).toBe("usable");

    await sweepAfterMonths(11);
    expect(await stored()).toHaveLength(1);
    expect(await keyState(subject)).toBe("usable");

    expect((await sweepAfterMonths(13)).hardDeleted).toBe(1);
    expect(await stored()).toEqual([]);
    expect(await keyState(subject)).toBe("erased");
  });
});
