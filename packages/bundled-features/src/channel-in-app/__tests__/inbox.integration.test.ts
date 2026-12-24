// What a person sees in the inbox of one tenant: paging, links, read state, withdrawn occasions,
// and what of it lies readable in the database.

import { describe, expect, test } from "bun:test";
import {
  configuredPiiSubjectKms,
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
} from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  createTenantDb,
  probeWriteHandler,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  IN_APP_NOTIFICATION_DELIVERED_EVENT,
  IN_APP_NOTIFICATION_RESOLVED_EVENT,
} from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { DeliveryHandlers } from "../../delivery/constants.ts";
import { collectChannels } from "../../delivery/delivery-service.ts";
import { InAppQueries } from "../constants.ts";
import { inAppTarget } from "../in-app-target.ts";
import { deleteExpiredInAppMessages } from "../retention.job.ts";
import { inAppMessagesTable } from "../tables.ts";
import { inAppSuite } from "./in-app-stage.ts";

// The way an app does it: its own handler, run by a normal user, withdraws through the system role.
const resolvingApp = defineFeature("withdraw-app", (r) => {
  r.systemScope();
  r.writeHandler({
    ...probeWriteHandler(
      "resolve",
      z.object({ subjectKey: z.string() }),
      (ctx, payload, { tenantId }) =>
        ctx.dispatch.writeAs(createSystemUser(tenantId), DeliveryHandlers.withdraw, payload),
      ["User"],
    ),
    systemScope: true,
  });
});

const { stack, deliver, inbox, titlesOf, rowOf, markRead, readState, framesOf, failPushesTo } =
  inAppSuite({}, [resolvingApp]);

type Reader = ReturnType<typeof userOfNewTenant>;
const newReader = () => userOfNewTenant(["User"]);
const storedOf = (reader: Reader) =>
  selectMany(stack.db, inAppMessagesTable, { userId: reader.id });

describe("channel-in-app inbox", () => {
  test("pages newest-first with a cursor and reports the total of all matching messages", async () => {
    const reader = newReader();
    await deliver(reader, ["Paged 1", "Paged 2", "Paged 3", "Paged 4", "Paged 5"]);
    const pageAfter = async (cursor?: string | null) => {
      const { rows, total, nextCursor } = await inbox(reader, {
        limit: 2,
        cursor: cursor ?? undefined,
      });
      return { titles: rows.map((row) => row.title), total, nextCursor };
    };

    const first = await pageAfter();
    expect(first).toEqual({
      titles: ["Paged 5", "Paged 4"],
      total: 5,
      nextCursor: expect.any(String),
    });
    const second = await pageAfter(first.nextCursor);
    expect(second.titles).toEqual(["Paged 3", "Paged 2"]);
    expect(second.nextCursor).not.toBeNull();
    const last = await pageAfter(second.nextCursor);
    expect(last).toEqual({ titles: ["Paged 1"], total: 5, nextCursor: null });
  });

  test("unreadOnly narrows both the rows and the total", async () => {
    const reader = newReader();
    await deliver(reader, ["Unread", "Read"]);
    await markRead(reader, (await rowOf(reader, "Read")).id);

    const { rows, total } = await inbox(reader, { unreadOnly: true });
    expect(rows).toMatchObject([{ title: "Unread", isRead: false }]);
    expect(total).toBe(1);
    expect((await inbox(reader)).total).toBe(2);
  });

  test("another user of the tenant sees nothing of it", async () => {
    const reader = newReader();
    await deliver(reader, "Private");
    const theirs = await inbox(colleagueOf(reader, ["User"]));
    expect(theirs).toEqual({ rows: [], total: 0, nextCursor: null });
  });

  const target = inAppTarget("tickets:screen:detail", "ticket-7");
  test.each([
    ["a target comes back as an object", target, target, { target, extra: 1 }],
    // A malformed target drops only the link, never the notification.
    ["a malformed target is dropped", { screenId: "javascript:alert(1)" }, null, { extra: 1 }],
  ])("%s, the notification is delivered", async (_case, sent, shown, storedData) => {
    const reader = newReader();
    const statuses = await deliver(reader, "Linked", { data: { target: sent, extra: 1 } });
    expect(statuses).toEqual(["sent"]);
    expect((await rowOf(reader, "Linked")).target).toEqual(shown);
    const [stored] = await storedOf(reader);
    expect(JSON.parse(String(stored?.["data"]))).toEqual(storedData);
  });

  test("a failing SSE push keeps the delivery sent and the row stored", async () => {
    const reader = newReader();
    failPushesTo(reader);
    expect(await deliver(reader, "Offline push")).toEqual(["sent"]);
    expect(await titlesOf(reader)).toEqual(["Offline push"]);
  });

  test("the delivered frame carries only a signal, no title or body", async () => {
    const reader = newReader();
    await deliver(reader, "Signal only");
    const frames = framesOf(reader);
    expect(frames.map((frame) => frame.type)).toEqual([IN_APP_NOTIFICATION_DELIVERED_EVENT]);
    expect(IN_APP_NOTIFICATION_DELIVERED_EVENT).toBe("channel-in-app:event:delivered");
    const keys = Object.keys(frames[0]?.data ?? {});
    expect(keys.sort()).toEqual(["id", "notificationType", "userId"]);
  });
});

describe("read state for the sender", () => {
  test("a SystemAdmin sees null, then the read time, never a title or body", async () => {
    const reader = newReader();
    const operator = colleagueOf(reader, ["SystemAdmin"]);
    await deliver(reader, "Keyed", { idempotencyKey: "keyed" });
    expect(await readState(operator, ["keyed", "unknown"])).toEqual({
      rows: [{ key: "keyed", readAt: null }],
    });

    await markRead(reader, (await rowOf(reader, "Keyed")).id);
    const read = await readState(operator, ["keyed"]);
    expect(read).toEqual({ rows: [{ key: "keyed", readAt: expect.any(String) }] });
  });

  test("a job's system user reads the keys of its own tenant only", async () => {
    const [reader, foreignReader] = [newReader(), newReader()];
    await deliver(reader, "Own", { idempotencyKey: "own" });
    await deliver(foreignReader, "Foreign", { idempotencyKey: "foreign" });
    const jobUser = createSystemUser(reader.tenantId);
    const keys = ["own", "foreign"];
    const seen = await stack.dispatcher.query(InAppQueries.readStateByKeys, { keys }, jobUser);
    expect(seen).toEqual({ rows: [{ key: "own", readAt: null }] });
  });

  test("a user without the SystemAdmin role is refused", async () => {
    const refused = await stack.http.query(
      InAppQueries.readStateByKeys,
      { keys: ["own"] },
      newReader(),
    );
    expect(refused.status).toBe(403);
  });

  test("the waiting mail learns that this person read the message of this call", async () => {
    const reader = newReader();
    // Through the mounted channel, so a registration that drops wasRead fails here.
    const channel = collectChannels(stack.registry).find((entry) => entry.name === "inApp");
    const wasRead = ({ id: userId, tenantId }: Reader, notifyCallId: string) =>
      channel?.wasRead?.(stack.db, { tenantId, userId, notifyCallId });
    await deliver(reader, "Waited", { notifyCallId: "call-a" });
    await deliver(reader, "Other", { notifyCallId: "call-b" });
    expect(await wasRead(reader, "call-a")).toBe(false);

    await markRead(reader, (await rowOf(reader, "Waited")).id);
    expect(await wasRead(reader, "call-a")).toBe(true);
    expect(await wasRead(reader, "call-b")).toBe(false);
    expect(await wasRead(colleagueOf(reader, ["User"]), "call-a")).toBe(false);
  });
});

describe("inbox after a withdrawal", () => {
  const resolve = (user: Reader, subjectKey: string) =>
    stack.http.writeOk("withdraw-app:write:resolve", { subjectKey }, user);

  test("messages of the occasion are resolved and read, others stay open", async () => {
    const reader = newReader();
    await deliver(reader, ["Printer down", "Opened before"], { subjectKey: "printer-3" });
    await deliver(reader, "Other thing", { subjectKey: "printer-4" });
    await deliver(reader, "No key");
    await markRead(reader, (await rowOf(reader, "Opened before")).id);

    await resolve(reader, "printer-3");

    for (const title of ["Printer down", "Opened before"]) {
      const resolved = await rowOf(reader, title);
      expect(resolved).toMatchObject({ isRead: true, resolvedAt: expect.any(String) });
    }
    const { rows } = await inbox(reader, { unreadOnly: true });
    expect(rows).toMatchObject([
      { title: "No key", resolvedAt: null },
      { title: "Other thing", resolvedAt: null },
    ]);
  });

  test("the same key in another tenant is untouched", async () => {
    const [reader, foreignReader] = [newReader(), newReader()];
    await deliver(reader, "Mine", { subjectKey: "printer" });
    await deliver(foreignReader, "Theirs", { subjectKey: "printer" });
    await resolve(foreignReader, "printer");
    expect((await rowOf(foreignReader, "Theirs")).resolvedAt).not.toBeNull();
    expect((await rowOf(reader, "Mine")).resolvedAt).toBeNull();
  });

  test("resolving the same key again leaves the time of the first resolution", async () => {
    const reader = newReader();
    const resolvedAt = async (title: string) => (await rowOf(reader, title)).resolvedAt ?? "";
    await deliver(reader, "First alarm", { subjectKey: "printer" });
    await resolve(reader, "printer");
    const first = await resolvedAt("First alarm");

    await deliver(reader, "Second alarm", { subjectKey: "printer" });
    await resolve(reader, "printer");
    expect(await resolvedAt("First alarm")).toBe(first);
    expect(Date.parse(await resolvedAt("Second alarm"))).toBeGreaterThanOrEqual(Date.parse(first));
  });

  test("only a withdrawal that changes a row signals the reader", async () => {
    const reader = newReader();
    await deliver(reader, "Signalled", { subjectKey: "printer" });
    const resolvedFrames = () =>
      framesOf(reader).filter((frame) => frame.type === IN_APP_NOTIFICATION_RESOLVED_EVENT);
    await resolve(reader, "no-such-key");
    expect(resolvedFrames()).toEqual([]);
    await resolve(reader, "printer");
    expect(resolvedFrames()).toMatchObject([{ data: { userId: reader.id } }]);
  });
});

describe("stored messages", () => {
  subjectKeysForEachTest();

  test("lie encrypted and are unreadable once the user key is erased", async () => {
    const reader = newReader();
    const secret = { body: "secret body", data: { note: "secret data" } };
    await deliver(reader, "Invoice for Ada", secret);
    const [stored] = await storedOf(reader);
    for (const column of ["title", "body", "data"]) {
      expect(isPiiCiphertext(String(stored?.[column]))).toBe(true);
    }
    const shown = async () => (await inbox(reader)).rows;
    expect(await shown()).toMatchObject([{ title: "Invoice for Ada", body: "secret body" }]);

    const subject = { kind: "user", userId: reader.id } as const;
    await configuredPiiSubjectKms()?.eraseKey(subject, { requestId: "forget-ada" });
    const erased = { title: PII_ERASED_SENTINEL, body: PII_ERASED_SENTINEL };
    expect(await shown()).toMatchObject([erased]);
  });

  test("stored as plaintext before the upgrade are still shown", async () => {
    const reader = newReader();
    await createTenantDb({ db: stack.db, tenantId: reader.tenantId }).insertOne(
      inAppMessagesTable,
      { userId: reader.id, notificationType: "probe", title: "Old plaintext" },
    );
    expect(await titlesOf(reader)).toEqual(["Old plaintext"]);
  });

  test("are deleted after 12 months, not before", async () => {
    const reader = newReader();
    const db = createTenantDb({ db: stack.db, tenantId: reader.tenantId });
    await deliver(reader, "Aging");
    const inDays = (days: number) => Temporal.Now.instant().add({ hours: 24 * days });
    await deleteExpiredInAppMessages(db, inDays(300));
    expect(await storedOf(reader)).toHaveLength(1);
    await deleteExpiredInAppMessages(db, inDays(400));
    expect(await storedOf(reader)).toHaveLength(0);
  });
});
