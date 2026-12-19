// The life of a message around the edges: the lifetime starts when sending could start, a message with
// nobody left to hand over ends, an emptied field means nothing, the list finds old messages, and
// taking an approval back leaves a trace until the next approval.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import {
  BroadcastErrors,
  BroadcastHandlers,
  BroadcastQueries,
  BroadcastScope,
  BroadcastState,
} from "../constants.ts";
import { broadcastsTable } from "../tables.ts";
import {
  firstTenantId,
  type Operator,
  sampleContent,
  secondTenantId,
  seedOperator,
} from "./broadcasts-harness.ts";
import {
  approvedBroadcast,
  detailOf,
  mailsTo,
  newMember,
  oneMinute,
  peopleWithoutAddress,
  resetSendState,
  runSendJob,
  type SendStack,
  setupSendStack,
  stopBroadcast,
} from "./broadcasts-send-harness.ts";

let send: SendStack;
let author: Operator;
let reviewer: Operator;

beforeAll(async () => {
  send = await setupSendStack();
  author = await seedOperator(send.stack, "Anna Betrieb");
  reviewer = await seedOperator(send.stack, "Ben Betrieb");
});

afterAll(async () => {
  await send.stack.cleanup();
});

beforeEach(resetSendState);

type Detail = {
  version: number;
  state: string;
  countNow: number;
  linkUrl: string;
  linkLabel: string;
  sendAt: string | null;
  withdrawnText: string;
  stoppedText: string;
  nextStepText: string;
};

const detail = (id: string, as: Operator) =>
  send.stack.http.queryOk<Detail>(BroadcastQueries.detail, { id }, as);

const create = async (content: Record<string, unknown>): Promise<string> =>
  (await send.stack.http.writeOk<{ id: string }>(BroadcastHandlers.create, content, author)).id;

// Submit by the author, approve by the reviewer: the same two steps every time a text is reviewed.
async function submitAndApprove(id: string): Promise<void> {
  const draft = await detail(id, author);
  await send.stack.http.writeOk(BroadcastHandlers.submit, { id, version: draft.version }, author);
  const review = await detail(id, reviewer);
  await send.stack.http.writeOk(
    BroadcastHandlers.approve,
    { id, version: review.version, expectedCount: review.countNow },
    reviewer,
  );
}

describe("ending", () => {
  // First test of the file: the only member sits in the second tenant, which is closed after approval.
  test("an approved message whose only people sit in a closed tenant ends as done", async () => {
    const north = await newMember(send, secondTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    await updateRows(
      send.stack.db,
      tenantTable,
      { isEnabled: false },
      { id: secondTenantId },
      { projectionOnly: "test closes the tenant after seeding" },
    );
    await runSendJob(send, firstTenantId);
    const ended = await detailOf(send, id, reviewer);
    await updateRows(
      send.stack.db,
      tenantTable,
      { isEnabled: true },
      { id: secondTenantId },
      { projectionOnly: "test reopens the tenant" },
    );
    expect(mailsTo(north)).toBe(0);
    expect(ended.state).toBe(BroadcastState.done);
  });

  test("a date long past counts from the approval: everyone in both tenants gets the mail", async () => {
    const berger = await newMember(send, firstTenantId);
    const north = await newMember(send, secondTenantId);
    const fifteenDaysAgo = Temporal.Now.instant()
      .subtract({ hours: 15 * 24 })
      .toString();
    const id = await approvedBroadcast(send, author, reviewer, {
      ...sampleContent,
      sendAt: fifteenDaysAgo,
    });
    await oneMinute(send);
    await oneMinute(send);
    expect(mailsTo(berger)).toBe(1);
    expect(mailsTo(north)).toBe(1);
    expect((await detailOf(send, id, reviewer)).state).toBe(BroadcastState.done);
  });

  test("a copy of a message with a date starts without one", async () => {
    await newMember(send, firstTenantId);
    const id = await create({
      ...sampleContent,
      sendAt: Temporal.Now.instant().add({ hours: 48 }).toString(),
    });
    const copy = await send.stack.http.writeOk<{ id: string }>(
      BroadcastHandlers.copy,
      { id },
      author,
    );
    expect((await detail(copy.id, author)).sendAt).toBeNull();
  });
});

describe("the form", () => {
  test("empty link and date fields mean nothing, and a link can be taken away again", async () => {
    const id = await create({
      ...sampleContent,
      linkUrl: "https://example.com/info",
      linkLabel: "Mehr erfahren",
      sendAt: Temporal.Now.instant().add({ hours: 48 }).toString(),
    });
    const before = await detail(id, author);
    expect(before.linkUrl).toBe("https://example.com/info");
    await send.stack.http.writeOk(
      BroadcastHandlers.change,
      { ...sampleContent, id, version: before.version, linkUrl: "", linkLabel: "", sendAt: "" },
      author,
    );
    const after = await detail(id, author);
    expect(after.linkUrl).toBe("");
    expect(after.linkLabel).toBe("");
    expect(after.sendAt).toBeNull();
  });

  test("a chosen tenant that is no id is refused as an input error", async () => {
    const refused = await send.stack.http.writeErr(
      BroadcastHandlers.create,
      { ...sampleContent, scope: BroadcastScope.chosen, chosenTenantIds: ["abc"] },
      author,
    );
    expect(refused.code).toBe("validation_error");
  });

  test("a link without its label is still refused when only the label is emptied", async () => {
    const id = await create({
      ...sampleContent,
      linkUrl: "https://example.com/info",
      linkLabel: "Mehr",
    });
    const before = await detail(id, author);
    const refused = await send.stack.http.writeErr(
      BroadcastHandlers.change,
      {
        ...sampleContent,
        id,
        version: before.version,
        linkUrl: "https://example.com/info",
        linkLabel: "",
      },
      author,
    );
    expect(refused.i18nKey).toBe(`broadcasts.errors.${BroadcastErrors.incomplete}`);
  });
});

describe("the list", () => {
  test("state, period and search narrow the list before it is cut to 25 rows", async () => {
    const oldest = await Promise.all(
      ["Umfrage zur Hotline", "Umfrage zum Jahreswechsel", "Umfrage zu Rechnungen"].map((subject) =>
        create({ ...sampleContent, subject }),
      ),
    );
    await newMember(send, firstTenantId);
    const submitted = oldest[0] as string;
    await send.stack.http.writeOk(
      BroadcastHandlers.submit,
      { id: submitted, version: (await detail(submitted, author)).version },
      author,
    );
    for (let n = 0; n < 27; n += 1)
      await create({ ...sampleContent, subject: `Hinweis Nummer ${n}` });

    const list = (payload: Record<string, unknown>) =>
      send.stack.http.queryOk<{ rows: { id: string; subject: string }[] }>(
        BroadcastQueries.list,
        payload,
        author,
      );
    expect((await list({})).rows).toHaveLength(25);
    const found = await list({ search: "UMFRAGE" });
    expect(found.rows.map((row) => row.subject).sort()).toEqual([
      "Umfrage zu Rechnungen",
      "Umfrage zum Jahreswechsel",
      "Umfrage zur Hotline",
    ]);
    const inReview = await list({
      filters: [{ field: "state", op: "in", value: [BroadcastState.inReview] }],
    });
    expect(inReview.rows.map((row) => row.id)).toEqual([submitted]);
    expect((await list({ to: "2020-01-01" })).rows).toHaveLength(0);
    expect((await list({ from: "2020-01-01" })).rows).toHaveLength(25);

    // The first moment of the next day is no longer part of the period.
    await updateRows(
      send.stack.db,
      broadcastsTable,
      { insertedAt: Temporal.Instant.from("2021-03-02T00:00:00Z") },
      { id: submitted },
      { projectionOnly: "the test needs a message written at an exact moment in the past" },
    );
    expect((await list({ from: "2021-03-01", to: "2021-03-01" })).rows).toHaveLength(0);
    expect((await list({ from: "2021-03-02", to: "2021-03-02" })).rows).toHaveLength(1);
  });
});

describe("taking an approval back", () => {
  test("changing an approved text names who did it, until the next approval", async () => {
    await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    expect((await detail(id, reviewer)).withdrawnText).toBe("");
    const approved = await detail(id, author);
    await send.stack.http.writeOk(
      BroadcastHandlers.change,
      { ...sampleContent, id, version: approved.version, subject: "Wartung am Sonntag" },
      author,
    );
    expect((await detail(id, author)).withdrawnText).not.toBe("");
    await submitAndApprove(id);
    expect((await detail(id, reviewer)).withdrawnText).toBe("");
    await stopBroadcast(send, id, reviewer);
  });

  test("recalling an approved text names who did it", async () => {
    await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    const approved = await detail(id, reviewer);
    await send.stack.http.writeOk(
      BroadcastHandlers.recall,
      { id, version: approved.version },
      reviewer,
    );
    expect((await detail(id, reviewer)).withdrawnText).not.toBe("");
  });

  test("taking back a text that waited for approval leaves no such trace", async () => {
    await newMember(send, firstTenantId);
    const id = await create(sampleContent);
    const draft = await detail(id, author);
    await send.stack.http.writeOk(BroadcastHandlers.submit, { id, version: draft.version }, author);
    const submitted = await detail(id, reviewer);
    await send.stack.http.writeOk(
      BroadcastHandlers.recall,
      { id, version: submitted.version },
      reviewer,
    );
    expect((await detail(id, reviewer)).withdrawnText).toBe("");
  });
});

describe("stopping and resuming", () => {
  test("the next step is named on a stopped message only, and resuming clears who stopped", async () => {
    await newMember(send, firstTenantId);
    const id = await approvedBroadcast(send, author, reviewer);
    expect((await detail(id, reviewer)).nextStepText).toBe("");
    await stopBroadcast(send, id, reviewer);
    const stopped = await detail(id, reviewer);
    expect(stopped.nextStepText).not.toBe("");
    expect(stopped.stoppedText).not.toBe("");
    await send.stack.http.writeOk(
      BroadcastHandlers.resume,
      { id, version: stopped.version },
      reviewer,
    );
    const resumed = await detail(id, reviewer);
    expect(resumed.stoppedText).toBe("");
    expect(resumed.nextStepText).toBe("");
    await stopBroadcast(send, id, reviewer);
  });
});

describe("the probe", () => {
  test("without an address the probe is refused and says why", async () => {
    const id = await create(sampleContent);
    peopleWithoutAddress.add(reviewer.id);
    const refused = await send.stack.http.writeErr(BroadcastHandlers.probe, { id }, reviewer);
    expect(refused.i18nKey).toBe(`broadcasts.errors.${BroadcastErrors.noAddress}`);
  });
});
