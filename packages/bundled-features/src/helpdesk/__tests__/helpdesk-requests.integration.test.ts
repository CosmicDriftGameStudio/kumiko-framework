// A request after it arrived: report, reply, attachments, delivery status, notes, who sees what.
import { beforeEach, describe, expect, test } from "bun:test";
import { MAX_LIST_LIMIT, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";
import { InAppHandlers, InAppQueries } from "../../channel-in-app/index.ts";
import { DeliveryQueries } from "../../delivery/index.ts";
import { helpdeskOpenRequestsPanels } from "../panels.ts";
import {
  HELPDESK_CLIENT_PATH,
  HelpdeskConfigKeys,
  HelpdeskErrors,
  HelpdeskHandlers,
  HelpdeskQueries,
  HelpdeskScreens,
  helpdeskIdempotencyKeys,
} from "../web/constants.ts";
import { helpdeskStage, PDF_BYTES } from "./helpdesk-test-stack.ts";

const app = helpdeskStage();
const http = () => app.stack.http;
let secondAdmin: SessionUser;
let rita: SessionUser;

beforeEach(async () => {
  secondAdmin = await app.seedAdmin("admin2@example.com");
  rita = await app.seedReporter("rita@example.com");
});

/** A website request from ada@example.com, with the mails about its arrival cleared. */
async function adasRequest(): Promise<string> {
  const id = await app.submitted({ email: "ada@example.com" });
  app.sentMails.length = 0;
  return id;
}

const onlyRequest = async () => {
  const rows = await app.requests();
  expect(rows).toHaveLength(1);
  return rows[0];
};

describe("report", () => {
  test("takes the origin from the session and confirms by mail", async () => {
    await app.report(rita);
    const row = await onlyRequest();
    expect(row).toMatchObject({
      source: "admin",
      reporterUserId: rita.id,
      reporterTenantName: "Reporter GmbH",
      email: "rita@example.com",
    });
    expect(row?.["reporterTenantPlan"] ?? null).toBeNull();
    expect(app.mailsTo("admin1@example.com")).toHaveLength(1);
    expect(app.mailsTo("rita@example.com")).toHaveLength(1);
  });

  test("needs a session but no admin role", async () => {
    const payload = { kind: "bug", subject: "x", message: "y" };
    const write = { type: HelpdeskHandlers.report, payload };
    expect((await http().raw("POST", "/api/write", write)).status).toBe(401);

    await app.report({ ...rita, roles: ["Viewer"] });
    expect(await onlyRequest()).toMatchObject({ source: "admin", reporterUserId: rita.id });
  });

  test("a user may file ten reports an hour", async () => {
    for (let filed = 0; filed < 10; filed += 1) await app.report(rita);
    const eleventh = { kind: "bug", subject: "Crash", message: "It crashes." };
    const failure = await http().writeErr(HelpdeskHandlers.report, eleventh, rita);
    expect(failure.httpStatus).toBe(429);
  });

  test("without a subject the first sentence is the heading", async () => {
    await app.report(rita, { subject: "", message: "The export fails. Since Monday." });
    expect((await onlyRequest())?.["subject"]).toBe("The export fails.");
  });

  test("a key inside the page path is not stored, record ids stay", async () => {
    const recordId = "0198c1f2-7a3b-7c4d-9e5f-0123456789ab";
    await app.report(rita, { page: `/monitors/${recordId}/invite/aB3dE5gH7jK9mN1pQ3sT5v` });
    expect((await onlyRequest())?.["page"]).toBe(`/monitors/${recordId}/invite/…`);
  });

  test("the page of the report is stored without query string", async () => {
    await app.report(rita, { page: "/invoices/42?token=secret#top" });
    expect((await onlyRequest())?.["page"]).toBe("/invoices/42");
  });
});

describe("reply", () => {
  test("reaches an anonymous reporter by mail with Reply-To and the quoted request", async () => {
    const id = await adasRequest();
    await app.setConfig(HelpdeskConfigKeys.replyTo, "support@acme.example");
    expect((await app.reply(id, "Use Settings > Export.")).status).toBe("answered");

    const mails = app.mailsTo("ada@example.com");
    expect(mails).toHaveLength(1);
    expect(mails[0]?.replyTo).toBe("support@acme.example");
    expect(mails[0]?.html).toContain("Use Settings &gt; Export.");
    expect(mails[0]?.html).toContain("How do I export my data?");
    expect(await onlyRequest()).toMatchObject({ status: "answered", replyCount: 1 });
    expect(await app.replies()).toHaveLength(1);
  });

  test("without a configured reply-to, the replying admin's address is the Reply-To", async () => {
    await app.reply(await adasRequest(), "Done.", {}, secondAdmin);
    expect(app.mailsTo("ada@example.com")[0]?.replyTo).toBe("admin2@example.com");
  });

  test("markDone closes the request with the reply", async () => {
    const answer = await app.reply(await adasRequest(), "All good.", { markDone: true });
    expect(answer.status).toBe("done");
    const row = await onlyRequest();
    expect(row?.["status"]).toBe("done");
    expect(row?.["closedAt"]).toBeTruthy();
  });

  test("an unknown request id is a 404 and sends nothing", async () => {
    const payload = { requestId: crypto.randomUUID(), message: "hello" };
    expect(await app.writeOutcome(HelpdeskHandlers.reply, payload)).toStartWith("404 ");
    expect(app.sentMails).toEqual([]);
  });
});

describe("attachments", () => {
  test("a reported file moves to the system tenant, where a SystemAdmin downloads it", async () => {
    const uploadId = await app.upload(rita, HelpdeskScreens.report, "log.pdf");
    const id = await app.report(rita, { fileIds: [uploadId] });

    expect((await onlyRequest())?.["fileCount"]).toBe(1);
    const { fileCount, fileIds } = await app.requestDetail(id);
    expect(fileCount).toBe(1);
    expect(fileIds).not.toContain(uploadId);

    const download = await app.fileRequest(app.admin, `/${fileIds[0]}`);
    expect(download.status).toBe(200);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(PDF_BYTES);
    expect(download.headers.get("content-disposition")).toContain("log.pdf");
    expect((await app.fileRequest(rita, `/${uploadId}`)).status).toBe(404);
  });

  test("a file uploaded by someone else is refused and nothing is stored", async () => {
    const otto = await app.seedReporter("otto@example.com", "Other GmbH");
    const foreignId = await app.upload(otto, HelpdeskScreens.report, "foreign.pdf");
    const payload = { kind: "bug", subject: "Crash", message: "Mine?", fileIds: [foreignId] };
    expect(await app.writeOutcome(HelpdeskHandlers.report, payload, rita)).toStartWith("422 ");
    expect(await app.requests()).toEqual([]);
    expect(app.sentMails).toEqual([]);
    expect((await app.fileRequest(otto, `/${foreignId}`)).status).toBe(200);
  });

  test.each([
    ["in the system tenant, whose upload is kept in place,", async () => app.admin, 200],
    ["signed in to another tenant", () => app.seedRoamingAdmin("roaming@example.com"), 404],
  ])(
    "an admin %s attaches an uploaded file to the reply mail",
    async (_where, findAdmin, uploadStatus) => {
      const id = await adasRequest();
      const replier = await findAdmin();
      const uploadId = await app.upload(replier, HelpdeskScreens.replyMail, "answer.pdf");
      await app.reply(id, "See attached.", { fileIds: [uploadId] }, replier);

      const attachments = app.mailsTo("ada@example.com").flatMap((mail) => mail.attachments ?? []);
      expect(attachments[0]).toMatchObject({ fileName: "answer.pdf", content: PDF_BYTES });
      expect((await app.replies())[0]?.["fileIds"]).toHaveLength(1);
      expect((await app.fileRequest(replier, `/${uploadId}`)).status).toBe(uploadStatus);
    },
  );

  test("a signed-in reporter is answered by mail and in-app, with the file", async () => {
    const id = await app.report(rita);
    app.sentMails.length = 0;
    const uploadId = await app.upload(app.admin, HelpdeskScreens.reply, "in-app.pdf");
    await app.reply(id, "See attached.", { fileIds: [uploadId] });

    expect(app.mailsTo("rita@example.com")).toHaveLength(1);
    const [reply] = await app.replies();
    expect(reply?.["channels"]).toBe("email+inApp");
    expect(reply?.["fileIds"]).toHaveLength(1);
    const inbox = await http().queryOk<{ rows: { target: unknown }[] }>(
      InAppQueries.inbox,
      {},
      rita,
    );
    expect(inbox.rows[0]?.target).toEqual({ screenId: HelpdeskScreens.myRequest, entityId: id });
  });

  test.each([
    ["an unknown file", async () => crypto.randomUUID()],
    [
      "an upload from the in-app variant of the reply form",
      () => app.upload(app.admin, HelpdeskScreens.reply, "wrong-form.pdf"),
    ],
  ])("%s is refused and the request stays open", async (_case, fileId) => {
    const payload = {
      requestId: await adasRequest(),
      message: "See file.",
      fileIds: [await fileId()],
    };
    const outcome = await app.writeOutcome(HelpdeskHandlers.reply, payload);
    expect(outcome).toBe(`422 ${FrameworkReasons.fileRejected}`);
    expect((await onlyRequest())?.["status"]).toBe("open");
    expect(await app.replies()).toEqual([]);
  });
});

describe("write back", () => {
  test("reopens a done request, joins the thread and tells the SystemAdmins", async () => {
    const id = await app.report(rita, { subject: "Export fails" });
    expect(app.mailsTo("rita@example.com")[0]?.subject).toContain("Export fails");
    await app.reply(id, "Fixed.", { markDone: true });
    app.sentMails.length = 0;

    const uploadId = await app.upload(rita, HelpdeskScreens.writeBack, "again.pdf");
    const payload = { requestId: id, message: "Still broken.", fileIds: [uploadId] };
    await http().writeOk(HelpdeskHandlers.writeBack, payload, rita);

    const row = await onlyRequest();
    expect(row).toMatchObject({ status: "open", replyCount: 1 });
    expect(row?.["closedAt"] ?? null).toBeNull();
    expect(app.mailsTo("admin1@example.com")).toHaveLength(1);
    expect(app.mailsTo("admin1@example.com")[0]?.html).not.toContain("Still broken.");
    expect(app.mailsTo("rita@example.com")).toEqual([]);

    const thread = await http().queryOk<{
      rows: { authorName: string; message: string; fileIds: string[] }[];
    }>(HelpdeskQueries.replies, { id }, app.admin);
    expect(thread.rows[1]).toMatchObject({
      authorName: "Rita Reporter",
      message: "Still broken.",
    });
    expect(thread.rows[1]?.fileIds).toHaveLength(1);

    const mine = await http().queryOk<{ rows: { replyMessage: string }[] }>(
      HelpdeskQueries.myRequests,
      {},
      rita,
    );
    expect(mine.rows[0]?.replyMessage).toBe("Fixed.");

    const own = await http().queryOk<{ rows: { author: string; message: string }[] }>(
      HelpdeskQueries.myThread,
      { id },
      rita,
    );
    expect(own.rows.map((entry) => entry.author)).toEqual(["You", "Team at Acme", "You"]);
    expect(own.rows[1]?.message).toBe("Fixed.");
    expect(own.rows[2]?.message).toBe("Still broken.\n\n1 file attached");
    const head = await http().queryOk<Record<string, unknown>>(
      HelpdeskQueries.myRequest,
      { id },
      rita,
    );
    expect(head).toMatchObject({ requestId: id, subject: "Export fails", status: "open" });
  });

  test("someone else's request reads as missing and stays as it was", async () => {
    const id = await app.report(rita);
    const otto = await app.seedReporter("otto@example.com", "Other GmbH");
    const payload = { requestId: id, message: "Not mine." };
    expect(await app.writeOutcome(HelpdeskHandlers.writeBack, payload, otto)).toStartWith("404 ");
    for (const query of [HelpdeskQueries.myRequest, HelpdeskQueries.myThread]) {
      expect((await http().queryErr(query, { id }, otto)).httpStatus).toBe(404);
    }
    expect(await app.replies()).toEqual([]);
  });
});

describe("Telegram", () => {
  test("forwards to the configured chat; send-test reports the provider outcome", async () => {
    await app.configureTelegram();
    await adasRequest();
    const messages = app.telegramMessages();
    expect(messages).toHaveLength(1);
    expect(messages[0]?.bodyJson).toMatchObject({ chat_id: "-100123" });
    expect(messages[0]?.bodyText).toContain("New question on Acme");
    for (const typed of ["How do I export my data?", "ada@example.com", "Ada Lovelace"]) {
      expect(messages[0]?.bodyText).not.toContain(typed);
    }

    const sent = await http().writeOk(HelpdeskHandlers.sendTest, {}, app.admin);
    expect(sent["kind"]).toBe("sent");
    expect(app.telegramMessages()).toHaveLength(2);
  });

  test("send-test names a missing chat and a refusing provider", async () => {
    const sendTest = () => app.writeOutcome(HelpdeskHandlers.sendTest, {});
    expect(await sendTest()).toBe(`422 ${HelpdeskErrors.telegramChatMissing}`);
    await app.configureTelegram("123456:FAIL500tokenABCDEF_xyz");
    expect(await sendTest()).toBe(`422 ${HelpdeskErrors.telegramTestFailed}`);
  });
});

describe("delivery status", () => {
  type DeliveryRow = Record<"id" | "channel" | "recipient" | "at" | "status", string>;

  async function deliveryOf(id: string, as = app.admin): Promise<readonly DeliveryRow[]> {
    const query = HelpdeskQueries.requestDelivery;
    return (await http().queryOk<{ rows: DeliveryRow[] }>(query, { id }, as)).rows;
  }

  test("lists admin mails, Telegram and reply, also for an admin in another tenant", async () => {
    await app.configureTelegram();
    const id = await adasRequest();
    await app.reply(id, "Here you go.");

    const rows = await deliveryOf(id, await app.seedRoamingAdmin("roaming@example.com"));
    const summary = rows.map((row) => `${row.channel}, ${row.recipient}, ${row.status}`);
    expect(summary.sort()).toEqual([
      "email, Admin admin1@example.com (SystemAdmin), delivered",
      "email, Admin admin2@example.com (SystemAdmin), delivered",
      "reply-email, Ada Lovelace, delivered",
      "telegram, -100123, delivered",
    ]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(4);
  });

  test("an in-app reply shows as read with the time the reporter opened it", async () => {
    const id = await app.report(rita);
    await app.reply(id, "Check the billing page.");
    const inAppNote = async () =>
      (await deliveryOf(id)).find((row) => row.channel === "reply-in-app");
    const before = await inAppNote();
    expect(before?.status).toBe("delivered");

    const inbox = await http().queryOk<{ rows: { id: number }[] }>(InAppQueries.inbox, {}, rita);
    await http().writeOk(InAppHandlers.markRead, { id: inbox.rows[0]?.id }, rita);

    const after = await inAppNote();
    expect(after).toMatchObject({ status: "read", recipient: "Rita Reporter" });
    expect(after?.at).not.toBe(before?.at);
  });

  test("attempts-by-keys answers per idempotency key and never with an address", async () => {
    const id = await adasRequest();
    const admins = helpdeskIdempotencyKeys.admins(id);
    const { rows } = await http().queryOk<{ rows: { key: string; channel: string }[] }>(
      DeliveryQueries.attemptsByKeys,
      { keys: [admins, helpdeskIdempotencyKeys.confirmation(id)] },
      app.admin,
    );
    const adminRows = rows.filter((row) => row.key === admins);
    expect(adminRows).toHaveLength(2);
    expect(adminRows.map((row) => row.channel)).not.toContain("inApp");
    expect(JSON.stringify(rows)).not.toContain("@example.com");
    const stranger = await http().queryErr(DeliveryQueries.attemptsByKeys, { keys: ["x"] }, rita);
    expect(stranger.httpStatus).toBe(403);
  });
});

describe("operator view", () => {
  test("replies lists only the answers, oldest first", async () => {
    const id = await adasRequest();
    await app.reply(id, "First answer.");
    await app.reply(id, "Second answer.");
    const { rows } = await http().queryOk<{ rows: Record<string, unknown>[] }>(
      HelpdeskQueries.replies,
      { id },
      app.admin,
    );
    expect(rows.map((row) => row["message"])).toEqual(["First answer.", "Second answer."]);
    expect(rows[0]?.["authorName"]).toBe("Admin admin1@example.com");
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual([
      "authorName",
      "fileIds",
      "id",
      "message",
      "sentAt",
    ]);
  });

  test("request-detail adds reply-to, reply channels, version label and origin", async () => {
    expect(await app.requestDetail(await adasRequest(), secondAdmin)).toMatchObject({
      replyTo: "admin2@example.com",
      replyChannels: "email",
      versionLabel: null,
      origin: "website",
    });
    await app.setConfig(HelpdeskConfigKeys.replyTo, "support@acme.example");
    expect(await app.requestDetail(await app.report(rita))).toMatchObject({
      replyTo: "support@acme.example",
      replyChannels: "email+inApp",
      origin: "admin-report",
    });
  });

  test("open count and dashboard tile count only requests without answer or close", async () => {
    const [answered, closed] = [await app.submitted(), await app.submitted()];
    await app.submitted();
    const openCounts = async () => {
      const params = helpdeskOpenRequestsPanels()[0]?.params ?? {};
      const list = await http().queryOk<{ total: number }>(
        HelpdeskQueries.requestList,
        params,
        app.admin,
      );
      const open = await http().queryOk<{ count: number }>(
        HelpdeskQueries.openCount,
        {},
        app.admin,
      );
      return { count: open.count, tile: list.total };
    };
    expect(await openCounts()).toEqual({ count: 3, tile: 3 });
    await app.reply(answered, "On it.");
    expect(await openCounts()).toEqual({ count: 2, tile: 2 });
    await http().writeOk(HelpdeskHandlers.markDone, { id: closed }, app.admin);
    expect(await openCounts()).toEqual({ count: 1, tile: 1 });
  });

  test("only a SystemAdmin reaches the operator handlers, nobody the internal one", async () => {
    const id = crypto.randomUUID();
    for (const [type, payload] of [
      [HelpdeskHandlers.reply, { requestId: id, message: "hi" }],
      [HelpdeskHandlers.markDone, { id }],
      [HelpdeskHandlers.sendTest, {}],
    ] as const) {
      expect((await http().write(type, payload, rita)).status).toBe(403);
    }
    for (const [type, payload] of [
      [HelpdeskQueries.openCount, {}],
      [HelpdeskQueries.replies, { id }],
      [HelpdeskQueries.requestDelivery, { id }],
      [HelpdeskQueries.requestDetail, { id }],
    ] as const) {
      expect((await http().query(type, payload, rita)).status).toBe(403);
    }
    const internal = HelpdeskHandlers.forwardRequest;
    expect((await http().write(internal, { requestId: id }, app.admin)).status).toBe(403);
  });

  test("the browser client is served without login and is a single script", async () => {
    const res = await http().raw("GET", HELPDESK_CLIENT_PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/javascript");
    expect(await res.text()).toContain("KumikoHelpdesk");
  });
});

describe("notes", () => {
  async function seedOperator(email: string): Promise<SessionUser> {
    return { ...(await app.seedRoamingAdmin(email)), roles: ["SystemAdmin", "TenantAdmin"] };
  }

  test("each tenant reads only its own notes on a request, a stranger none", async () => {
    const id = await adasRequest();
    const first = await seedOperator("first@example.com");
    const second = await seedOperator("second@example.com");
    await app.addNote(id, "Written in the first tenant.", first);
    expect(await app.noteBodies(id, first)).toEqual(["Written in the first tenant."]);
    await app.addNote(id, "Written in the second tenant.", second);

    expect(await app.noteBodies(id, first)).toEqual(["Written in the first tenant."]);
    expect(await app.noteBodies(id, second)).toEqual(["Written in the second tenant."]);
    expect(await app.noteBodies(id, rita)).toEqual([]);
  });
});

describe("my-requests", () => {
  type MyRequests = {
    readonly rows: readonly Readonly<Record<string, unknown>>[];
    readonly nextCursor: string | null;
  };
  const myRequests = (as: SessionUser, payload: Record<string, unknown> = {}) =>
    http().queryOk<MyRequests>(HelpdeskQueries.myRequests, payload, as);
  const subjects = ({ rows }: MyRequests) => rows.map((row) => row["subject"]);

  test("each reporter sees only their own reports, across tenants", async () => {
    const otto = await app.seedReporter("otto@example.com", "Otto GmbH");
    await app.report(rita, { subject: "Rita export" });
    await app.report(otto, { subject: "Otto login" });
    expect(subjects(await myRequests(rita))).toEqual(["Rita export"]);
    expect(subjects(await myRequests(otto))).toEqual(["Otto login"]);
  });

  test("a row carries the whole answer, but no author, channels or contact data", async () => {
    const answer = "Please try again after the update. ".repeat(20).trim();
    const id = await app.report(rita, { subject: "Export fails" });
    const row = { id, kind: "bug", subject: "Export fails", createdAt: expect.any(String) };
    const open = { ...row, status: "open", answeredAt: null, replyMessage: null };
    expect((await myRequests(rita)).rows).toEqual([open]);

    await app.reply(id, answer);
    expect((await myRequests(rita)).rows).toEqual([
      { ...row, status: "answered", answeredAt: expect.any(String), replyMessage: answer },
    ]);
  });

  test("the newest of several answers is shown, other requests keep their own", async () => {
    const twice = await app.report(rita, { subject: "Two answers" });
    const once = await app.report(rita, { subject: "One answer" });
    await app.report(rita, { subject: "No answer" });
    await app.reply(twice, "First answer");
    await app.reply(twice, "Second answer");
    await app.reply(once, "Only answer");

    const { rows } = await myRequests(rita);
    expect(rows.map((row) => [row["subject"], row["replyMessage"]])).toEqual([
      ["No answer", null],
      ["One answer", "Only answer"],
      ["Two answers", "Second answer"],
    ]);
  });

  test("the payload of the list screen, its limit, sort direction and cursor apply", async () => {
    for (const subject of ["First", "Second", "Third"]) await app.report(rita, { subject });
    const screen = { limit: MAX_LIST_LIMIT, sort: "createdAt", sortDirection: "desc" };
    expect(subjects(await myRequests(rita, screen))).toEqual(["Third", "Second", "First"]);
    const oldest = { ...screen, sortDirection: "asc", limit: 1 };
    expect(subjects(await myRequests(rita, oldest))).toEqual(["First"]);

    const firstPage = await myRequests(rita, { limit: 2 });
    expect(subjects(firstPage)).toEqual(["Third", "Second"]);
    expect(firstPage.nextCursor).not.toBeNull();
    const lastPage = await myRequests(rita, { limit: 2, cursor: firstPage.nextCursor });
    expect(subjects(lastPage)).toEqual(["First"]);
    expect(lastPage.nextCursor).toBeNull();
  });

  test("a payload naming a user is rejected", async () => {
    const payload = { userId: app.admin.id };
    const res = await http().query(HelpdeskQueries.myRequests, payload, rita);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});
