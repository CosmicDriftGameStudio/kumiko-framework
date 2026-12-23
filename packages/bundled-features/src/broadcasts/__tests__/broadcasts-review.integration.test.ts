import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  SYSTEM_TENANT_ID,
  type TenantId,
  tenantChannel,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { outcomeOf, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { IN_APP_NOTIFICATION_DELIVERED_EVENT } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { InAppHandlers, InAppQueries } from "../../channel-in-app/constants.ts";
import { adminOf } from "../../delivery/__tests__/delivery-stage.ts";
import { USER_STATUS } from "../../user/index.ts";
import { userTable } from "../../user/schema/user.ts";
import {
  BroadcastErrors,
  BroadcastHandlers,
  BroadcastQueries,
  BroadcastScope,
  BroadcastState,
} from "../constants.ts";
import { broadcastsTable } from "../tables.ts";
import { BERGER, broadcastStage, NORTH, sampleContent, sums } from "./broadcasts-stage.ts";

const stage = broadcastStage();
const { stack, crew, detail, act, outcome, draft, inReview, approved } = stage;
const { approve, change, recall, reject, submit } = BroadcastHandlers;

type Page = { total: number; rows: { id: string; subject: string; resultText: string }[] };
const page = (query: string, payload: Record<string, unknown> = {}) =>
  stack.http.queryOk<Page>(query, payload, crew.anna);
const list = (payload?: Record<string, unknown>) => page(BroadcastQueries.list, payload);

beforeEach(() => stage.member(BERGER));

describe("only operators", () => {
  test("a team leader may call no handler and no query, with a valid payload", async () => {
    const payload = {
      ...sampleContent,
      id: await draft(),
      version: 1,
      reason: "Falscher Termin",
      note: "Bitte ändern",
      expectedCount: 0,
    };
    const leader = adminOf({ tenantId: BERGER });
    for (const name of Object.values(BroadcastHandlers)) {
      const refused = await outcomeOf(await stack.http.write(name, payload, leader));
      expect(refused, name).toBe("403 access_denied");
    }
    for (const name of Object.values(BroadcastQueries)) {
      const refused = await outcomeOf(await stack.http.query(name, payload, leader));
      expect(refused, name).toBe("403 access_denied");
    }
  });
});

describe("submitting needs someone who may approve", () => {
  test("an operator whose only colleague has left is told why it is refused", async () => {
    await updateRows(
      stack.db,
      userTable,
      { status: USER_STATUS.Deleted },
      { id: crew.ben.id },
      { projectionOnly: "test leaves one operator" },
    );
    const id = await draft();
    const { version } = await detail(id, crew.anna);
    const refused = await stack.http.writeErr(submit, { id, version }, crew.anna);
    expect(refused.i18nKey).toBe(`broadcasts.errors.${BroadcastErrors.needsSecondAdmin}`);
  });

  test("a second person who changed the text last does not count, a third one does", async () => {
    const id = await draft();
    await act(change, id, crew.ben, { ...sampleContent, subject: "Wartung am Sonntag" });
    expect(await outcome(submit, id, crew.anna)).toBe(`422 ${BroadcastErrors.needsSecondAdmin}`);

    await stage.newOperator("Cora Betrieb");
    await act(submit, id, crew.anna);
    expect((await detail(id)).state).toBe(BroadcastState.inReview);
  });
});

describe("approval needs a second person", () => {
  const SAME_AUTHOR = `422 ${BroadcastErrors.sameAuthor}`;
  let cora: Account;
  beforeEach(async () => {
    cora = await stage.newOperator("Cora Betrieb");
  });

  test("the author cannot approve and is not offered the button", async () => {
    const id = await inReview();
    expect(await detail(id, crew.anna)).toMatchObject({
      state: BroadcastState.inReview,
      canApprove: false,
    });
    expect(await outcome(approve, id, crew.anna)).toBe(SAME_AUTHOR);
  });

  test("a person who only changed the text cannot approve, also after a recall", async () => {
    const dora = await stage.newOperator("Dora Betrieb");
    const id = await draft();
    await act(change, id, crew.ben, { ...sampleContent, text: "Text von Ben" });
    await act(submit, id, cora);
    expect(await outcome(approve, id, crew.ben)).toBe(SAME_AUTHOR);

    await act(recall, id, crew.anna);
    await act(submit, id, crew.anna);
    expect((await detail(id, crew.ben)).canApprove).toBe(false);
    expect(await outcome(approve, id, crew.ben)).toBe(SAME_AUTHOR);
    expect((await detail(id, dora)).canApprove).toBe(true);
    await act(approve, id, dora);
  });

  test("a person who submitted cannot approve", async () => {
    const id = await draft();
    await act(submit, id, crew.ben);
    expect(await outcome(approve, id, crew.ben)).toBe(SAME_AUTHOR);
  });

  test("a third person approves, and the count is frozen", async () => {
    const id = await approved();
    await stage.member(BERGER);
    expect(await detail(id)).toMatchObject({ state: BroadcastState.approved, countNow: 1 });
  });

  test("a rejection shows who said no, and a new submission clears it", async () => {
    const id = await inReview();
    await act(reject, id, crew.ben, { note: "Bitte kürzer fassen." });
    const rejected = await detail(id, crew.anna);
    expect(rejected.rejectionNote).toBe("Bitte kürzer fassen.");
    expect(rejected.rejectedText).toContain("Ben Betrieb");

    await act(submit, id, crew.anna);
    expect(await detail(id, crew.anna)).toMatchObject({ rejectionNote: "", rejectedText: "" });
  });

  test("a different count than the one shown is refused", async () => {
    const id = await inReview();
    const refused = await outcome(approve, id, crew.ben, { expectedCount: 0 });
    expect(refused).toBe(`422 ${BroadcastErrors.countChanged}`);
  });

  test("a change after submitting takes the message back to a draft", async () => {
    const id = await inReview();
    await act(change, id, crew.anna, { ...sampleContent, text: "Geändert" });
    expect((await detail(id)).state).toBe(BroadcastState.draft);
  });
});

describe("what the screens say", () => {
  test("the result column is never empty: draft, waiting, rejected and approved", async () => {
    const drafted = await draft();
    const waiting = await inReview();
    const rejected = await inReview();
    await act(reject, rejected, crew.ben, { note: "Bitte kürzer fassen." });
    const open = await approved();

    const { rows } = await list();
    expect(Object.fromEntries(rows.map((row) => [row.id, row.resultText]))).toEqual({
      [drafted]: "nothing sent yet",
      [waiting]: "nothing sent yet",
      [rejected]: "Rejected, the reason is in the message",
      [open]: "1 still open",
    });
    expect((await detail(open)).resultText).toBe("1 still open");
  });

  test("a waiting message names the other operators who were told, never the author", async () => {
    await stage.newOperator("Cora Betrieb");
    const id = await draft();
    expect((await detail(id)).notifiedText).toBe("");
    await act(submit, id, crew.anna);
    const { notifiedText } = await detail(id);
    expect(notifiedText.split(", ").sort()).toEqual(["Ben Betrieb", "Cora Betrieb"]);
  });

  test("the text is not called final before sending begins", async () => {
    const id = await inReview();
    expect((await detail(id)).versionText).toBe("");
    await act(approve, id, crew.ben);
    expect((await detail(id)).versionText).toBe("");
  });

  test("changing an approved text names who did it, until the next approval", async () => {
    const id = await approved();
    expect((await detail(id)).withdrawnText).toBe("");
    await act(change, id, crew.anna, { ...sampleContent, subject: "Wartung am Sonntag" });
    expect((await detail(id)).withdrawnText).toContain("Anna Betrieb");
    await act(submit, id, crew.anna);
    await act(approve, id, crew.ben);
    expect((await detail(id)).withdrawnText).toBe("");
  });

  test("a recall is named only if the text was approved", async () => {
    const [wasApproved, wasWaiting] = [await approved(), await inReview()];
    await act(recall, wasApproved, crew.ben);
    await act(recall, wasWaiting, crew.ben);
    expect((await detail(wasApproved)).withdrawnText).toContain("Ben Betrieb");
    expect(await detail(wasWaiting)).toMatchObject({
      state: BroadcastState.draft,
      withdrawnText: "",
    });
  });

  test("the next step is named on a stopped message only, and resuming clears it", async () => {
    const id = await approved();
    expect((await detail(id)).nextStepText).toBe("");
    await stage.stop(id);
    const stopped = await detail(id);
    expect(stopped.nextStepText).not.toBe("");
    expect(stopped.stoppedText).toContain("Ben Betrieb");
    await stage.resume(id);
    expect(await detail(id)).toMatchObject({ stoppedText: "", nextStepText: "" });
  });
});

describe("the form", () => {
  const inTwoDays = () => new Date(Date.now() + 48 * 3_600_000).toISOString();
  const link = { linkUrl: "https://example.com/info", linkLabel: "Mehr erfahren" };

  test("empty link and date fields mean nothing, and a link can be taken away again", async () => {
    const id = await draft({ ...link, sendAt: inTwoDays() });
    const before = await detail(id);
    expect(before).toMatchObject(link);
    expect(before.sendAt).not.toBeNull();

    const emptied = { linkUrl: "", linkLabel: "", sendAt: "" };
    await act(change, id, crew.anna, { ...sampleContent, ...emptied });
    expect(await detail(id)).toMatchObject({ linkUrl: "", linkLabel: "", sendAt: null });
  });

  test("a copy of a message with a date starts without one", async () => {
    const id = await draft({ sendAt: inTwoDays() });
    const { id: copy } = await stack.http.writeOk<{ id: string }>(
      BroadcastHandlers.copy,
      { id },
      crew.anna,
    );
    expect((await detail(copy)).sendAt).toBeNull();
  });

  test("a chosen tenant that is no id is refused as an input error", async () => {
    const content = { ...sampleContent, scope: BroadcastScope.chosen, chosenTenantIds: ["abc"] };
    const refused = await stack.http.write(BroadcastHandlers.create, content, crew.anna);
    expect(await outcomeOf(refused)).toBe("400 validation_error");
  });

  test("a link whose label is emptied is refused", async () => {
    const id = await draft(link);
    const { version } = await detail(id);
    const refused = await stack.http.writeErr(
      change,
      { ...sampleContent, ...link, linkLabel: "", id, version },
      crew.anna,
    );
    expect(refused.i18nKey).toBe(`broadcasts.errors.${BroadcastErrors.incomplete}`);
  });

  test("removing a draft records the person, not the system user", async () => {
    const id = await draft();
    await act(BroadcastHandlers.remove, id, crew.anna);
    const events = await selectMany<{ createdBy: string }>(stack.db, eventsTable, {
      aggregateId: id,
    });
    expect(events.map((event) => event.createdBy)).toEqual([crew.anna.id, crew.anna.id]);
  });
});

describe("the list", () => {
  test("state, period and search narrow the list before it is cut to 25 rows", async () => {
    const midnight = await inReview({ subject: "Umfrage zur Hotline" });
    await updateRows(
      stack.db,
      broadcastsTable,
      { insertedAt: Temporal.Instant.from("2021-03-02T00:00:00Z") },
      { id: midnight },
      { projectionOnly: "test moves the message to the first moment of a day" },
    );
    await draft({ subject: "Umfrage zum Jahreswechsel" });
    await draft({ subject: "Umfrage zu Rechnungen" });
    for (let n = 0; n < 27; n += 1) await draft({ subject: `Hinweis Nummer ${n}` });

    const newest = await list();
    expect([newest.total, newest.rows.length]).toEqual([30, 25]);
    const found = await list({ search: "UMFRAGE" });
    expect(found.rows.map((row) => row.subject).sort()).toEqual([
      "Umfrage zu Rechnungen",
      "Umfrage zum Jahreswechsel",
      "Umfrage zur Hotline",
    ]);
    const waiting = { field: "state", op: "in", value: [BroadcastState.inReview] };
    expect((await list({ filters: [waiting] })).rows.map((row) => row.id)).toEqual([midnight]);
    expect((await list({ to: "2020-01-01" })).rows).toEqual([]);
    expect((await list({ from: "2020-01-01" })).rows).toHaveLength(25);

    // The first moment of the next day is no longer part of the period.
    expect((await list({ from: "2021-03-01", to: "2021-03-01" })).rows).toEqual([]);
    const thatDay = await list({ from: "2021-03-02", to: "2021-03-02" });
    expect(thatDay.rows.map((row) => row.id)).toEqual([midnight]);
  });

  test("recipients and list are read page by page with the full total", async () => {
    const people = [
      await stage.member(NORTH),
      await stage.member(NORTH),
      await stage.member(NORTH),
    ];
    const id = await draft({ scope: BroadcastScope.chosen, chosenTenantIds: [NORTH] });
    const other = await draft();
    const expectTwoPages = async () => {
      const first = await page(BroadcastQueries.recipients, { id, limit: 2 });
      const rest = await page(BroadcastQueries.recipients, { id, limit: 2, offset: 2 });
      expect([first.total, first.rows.length, rest.rows.length]).toEqual([3, 2, 1]);
      expect([...first.rows, ...rest.rows].map((row) => row.id).sort()).toEqual(
        people.map((person) => person.id).sort(),
      );
    };

    await expectTwoPages();
    await act(submit, id, crew.anna);
    await act(approve, id, crew.ben);
    await expectTwoPages();

    const newest = await list({ limit: 1 });
    const next = await list({ limit: 1, offset: 1 });
    expect([newest.total, next.total]).toEqual([2, 2]);
    expect([newest, next].flatMap(({ rows }) => rows.map((row) => row.id))).toEqual([other, id]);
  });
});

describe("the probe", () => {
  test("goes to the caller only, says it is a test and is not part of the numbers", async () => {
    const member = await stage.member(BERGER);
    const id = await draft();
    await act(BroadcastHandlers.probe, id, crew.anna);
    await stage.sendQueuedMails();

    expect(stage.transport.sent.map((mail) => mail.to)).toEqual([`${crew.anna.id}@mail.test`]);
    expect(await stage.entriesOf(member)).toEqual([]);
    const entries = await stage.entriesOf(crew.anna);
    expect(entries.map((entry) => entry.title)).toEqual([`Test: ${sampleContent.subject}`]);
    expect((await detail(id)).sums).toBeNull();

    await act(submit, id, crew.anna);
    await act(approve, id, crew.ben);
    expect((await detail(id)).sums).toEqual(sums({ waiting: 2 }));
  });

  test("without an address it is refused and says why", async () => {
    const id = await draft();
    stage.peopleWithoutAddress.add(crew.ben.id);
    const refused = await stack.http.writeErr(BroadcastHandlers.probe, { id }, crew.ben);
    expect(refused.i18nKey).toBe(`broadcasts.errors.${BroadcastErrors.noAddress}`);
  });
});

describe("operator notices in the home tenant", () => {
  const signedIn = (operator: Account, tenantId: TenantId) => ({
    ...operator,
    tenantId,
    roles: [...access.systemAdmin],
  });
  const unreadOf = async (operator: Account, tenantId: TenantId) =>
    (
      await stack.http.queryOk<{ count: number }>(
        InAppQueries.unreadCount,
        {},
        signedIn(operator, tenantId),
      )
    ).count;
  const listen = (tenantId: TenantId) => {
    const frames: unknown[] = [];
    stack.sseBroker.addClient(
      tenantChannel(tenantId),
      ({ type, data }) =>
        frames.push(...(type === IN_APP_NOTIFICATION_DELIVERED_EVENT ? [data] : [])),
      () => {},
    );
    return frames;
  };

  test("an approval request shows live in each operator's home inbox, once", async () => {
    const cora = await stage.newOperator("Cora Betrieb", [NORTH]);
    const dora = await stage.newOperator("Dora Betrieb", [BERGER, NORTH]);
    const emil = await stage.newOperator("Emil Betrieb");
    const gina = await stage.newOperator("Gina Betrieb", [BERGER]);
    const [first, second] = [listen(BERGER), listen(NORTH)];
    await inReview();

    expect({
      gina: await unreadOf(gina, BERGER),
      cora: await unreadOf(cora, NORTH),
      dora: [await unreadOf(dora, BERGER), await unreadOf(dora, NORTH)],
      emil: await unreadOf(emil, SYSTEM_TENANT_ID),
    }).toEqual({ gina: 1, cora: 1, dora: [1, 0], emil: 1 });
    expect(await stage.entriesOf(dora)).toHaveLength(1);
    expect(first).toContainEqual(expect.objectContaining({ userId: gina.id }));
    expect(second).toContainEqual(expect.objectContaining({ userId: cora.id }));

    const { rows } = await stack.http.queryOk<{ rows: { id: number }[] }>(
      InAppQueries.inbox,
      {},
      signedIn(gina, BERGER),
    );
    const read = async (reader: Account, tenantId: TenantId) =>
      (
        await stack.http.write(
          InAppHandlers.markRead,
          { id: rows[0]?.id },
          signedIn(reader, tenantId),
        )
      ).status;
    expect(await read(cora, NORTH)).toBe(404);
    expect(await unreadOf(gina, BERGER)).toBe(1);
    expect(await read(gina, BERGER)).toBe(200);
    expect(await unreadOf(gina, BERGER)).toBe(0);
    expect(await unreadOf(cora, NORTH)).toBe(1);
  });

  test("a rejection reaches the author in their home inbox", async () => {
    const writer = await stage.newOperator("Gina Betrieb", [BERGER]);
    const id = await draft({}, writer);
    await act(submit, id, writer);
    await act(reject, id, crew.ben, { note: "Bitte kürzer fassen." });
    expect(await unreadOf(writer, BERGER)).toBe(1);
  });
});
