// A letter is prepared (merged PDF, page and sheet count, price) right after it was sent, before
// anyone approves it.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { colleagueOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { letterSimulator } from "../../letter-provider-inmemory/simulator.ts";
import {
  LETTER_PREPARE_STALE_MS,
  type LetterApprovalMode,
  LetterErrors,
  LetterHandlers,
  LetterI18n,
  LetterJobs,
  LetterQueries,
} from "../constants.ts";
import { LetterProviderBudgetExhaustedError } from "../provider-resolver.ts";
import {
  APPROVER,
  CLERK,
  LETTER_PRICE,
  letterStage,
  SEND,
  SYSTEM_ADMIN,
  TENANT,
} from "./letter-harness.ts";

// No hold time: an automatically approved letter is handed over at once instead of the drain
// waiting for it.
const {
  approve,
  cancel,
  clock,
  drain,
  fileProvider,
  letter,
  letterInput,
  letterRow,
  pdfBytes,
  preview,
  refusal,
  runJobWithoutEventDelivery,
  seedDocument,
  setLimit,
  stack,
  stateOf,
  storageHooks,
} = letterStage({ handoverHoldMs: 0 });

const UNPREPARED = {
  state: "awaiting-approval",
  merged: false,
  pages: null,
  sheets: null,
  price: null,
  issue: null,
  mode: "manual",
  approved: false,
  approvedBy: null,
};
const PREPARED = { ...UNPREPARED, merged: true, pages: 3, sheets: 2, price: LETTER_PRICE };
const APPROVED = { ...PREPARED, state: "approved", approved: true, approvedBy: APPROVER.id };

async function preparationOf(letterId: string) {
  const row = await letterRow(letterId);
  return {
    state: await stateOf(letterId),
    merged: Boolean(row?.["mergedFileRefId"]),
    pages: row?.["pageCount"] ?? null,
    sheets: row?.["sheetCount"] ?? null,
    price: row?.["quotedNet"] == null ? null : Number(row["quotedNet"]),
    issue: row?.["preparationIssue"] ?? null,
    mode: row?.["approvalMode"],
    approved: Boolean(row?.["approvedAt"]),
    approvedBy: row?.["approvedBy"] ?? null,
  };
}

async function preparedLetter(approval: LetterApprovalMode = "manual"): Promise<string> {
  const letterId = await letter({}, CLERK, approval);
  await drain();
  return letterId;
}

async function letterWithTooManyPages(approval: LetterApprovalMode = "manual"): Promise<string> {
  letterSimulator.setCapabilities({ maxSheets: 1 });
  const letterId = await letter(
    { fileRefIds: [await seedDocument(await pdfBytes(5))] },
    CLERK,
    approval,
  );
  await drain();
  return letterId;
}

const storedFileCount = async () =>
  (await selectMany(stack().db, fileRefsTable, { tenantId: TENANT })).length;

describe("preparation after send", () => {
  test("a waiting letter is merged, counted and priced once; the preview reads that", async () => {
    const letterId = await preparedLetter();
    expect(await preparationOf(letterId)).toEqual(PREPARED);
    expect(letterSimulator.calls.quote).toBe(1);

    const shown = await preview(letterId);
    expect(shown.totalNet.amount).toBe(LETTER_PRICE);
    expect(shown.mergedFileRefId).toBe(String((await letterRow(letterId))?.["mergedFileRefId"]));
    expect(shown.preparationIssue).toBeUndefined();
    expect(letterSimulator.calls.quote).toBe(1);
  });

  test("a spent provider budget is a retryable domain error and stores no issue", async () => {
    const letterId = await letter();
    letterSimulator.setScenario({ quoteError: new LetterProviderBudgetExhaustedError(1_000) });
    const refused = await refusal(LetterQueries.preview, { letterId }, APPROVER);
    expect(refused).toBe(`422 ${LetterI18n.providerBusy}`);
    expect(await preparationOf(letterId)).toEqual(UNPREPARED);
  });

  test("approving a prepared letter neither prices nor uploads again", async () => {
    await setLimit(100_000);
    const letterId = await preparedLetter();
    const filesBefore = await storedFileCount();
    const mergedBefore = (await letterRow(letterId))?.["mergedFileRefId"];

    await approve(letterId);

    expect(await preparationOf(letterId)).toEqual(APPROVED);
    expect((await letterRow(letterId))?.["mergedFileRefId"]).toBe(mergedBefore);
    expect(letterSimulator.calls.quote).toBe(1);
    expect(await storedFileCount()).toBe(filesBefore);
  });

  test("a document fault is stored as the preparation issue and stops every approval", async () => {
    const faulty = { ...UNPREPARED, issue: LetterErrors.tooManySheets };
    const letterId = await letterWithTooManyPages();
    expect(await preparationOf(letterId)).toEqual(faulty);

    const { approve: one, approveMany: many } = LetterHandlers;
    const refusedOne = await refusal(one, { letterId }, APPROVER);
    expect(refusedOne).toBe(`422 ${LetterI18n.tooManySheets}`);
    await setLimit(100_000);
    const refusedMany = await refusal(many, { letterIds: [letterId] }, APPROVER);
    expect(refusedMany).toBe(`422 ${LetterI18n.notReadyForApproval}`);

    const automatic = await letterWithTooManyPages("auto");
    expect(await preparationOf(automatic)).toEqual({ ...faulty, mode: "auto" });
  });
});

describe("automatic approval", () => {
  test("a prepared letter is approved without an approver, in the sender's name", async () => {
    await setLimit(100_000);
    expect(await preparationOf(await preparedLetter("auto"))).toEqual({
      ...PREPARED,
      state: "accepted",
      mode: "auto",
      approved: true,
      approvedBy: CLERK.id,
    });
  });

  const overLimit = { ...PREPARED, mode: "auto", issue: LetterErrors.monthlyLimitNotCovered };

  test("a limit below the price keeps the letter waiting until someone approves it", async () => {
    await setLimit(50);
    const letterId = await preparedLetter("auto");
    expect(await preparationOf(letterId)).toEqual(overLimit);

    await setLimit(100_000);
    await approve(letterId);
    expect(await preparationOf(letterId)).toEqual({ ...APPROVED, mode: "auto" });
  });

  test("a batch prepared in parallel never approves past the monthly limit", async () => {
    const batchSize = 6;
    const coveredLetters = 2;
    await setLimit(coveredLetters * LETTER_PRICE + 10);
    const letterIds: string[] = [];
    for (let index = 0; index < batchSize; index += 1) {
      letterIds.push(await letter({}, CLERK, "auto"));
    }
    await Promise.all(
      letterIds.map((letterId) => stack().jobRunner?.dispatch(LetterJobs.prepare, { letterId })),
    );
    await drain();

    const letters = await Promise.all(letterIds.map(preparationOf));
    const waiting = letters.filter(({ state }) => state === UNPREPARED.state);
    expect(waiting.length).toBeGreaterThanOrEqual(batchSize - coveredLetters);
    expect(waiting).toEqual(waiting.map(() => overLimit));
  });

  test("an approval sent in the payload of an app handler is ignored", async () => {
    await setLimit(100_000);
    const input = { ...(await letterInput()), approval: "auto" };
    const { letterId } = await stack().http.writeOk<{ letterId: string }>(SEND, input, CLERK);
    await drain();
    expect(await preparationOf(letterId)).toEqual(PREPARED);
  });
});

test("the poll prepares a letter the prepare job missed once it is stale, not before", async () => {
  const letterId = await letter();
  // insertedAt is the real time of the send event, so the stack clock is set relative to it.
  const sentAt = Temporal.Now.instant();
  const pollAfter = async (milliseconds: number) => {
    clock().set(sentAt.add({ milliseconds }));
    await runJobWithoutEventDelivery(LetterJobs.poll);
    return preparationOf(letterId);
  };
  expect(await pollAfter(LETTER_PREPARE_STALE_MS - 60_000)).toEqual(UNPREPARED);
  expect(await pollAfter(LETTER_PREPARE_STALE_MS + 60_000)).toEqual(PREPARED);
});

describe("an upload that the run does not use", () => {
  // Runs `intervene` between the run's upload and its transaction.
  function afterNextUpload(intervene: () => Promise<unknown>): void {
    storageHooks.afterWrite = async () => {
      storageHooks.afterWrite = undefined;
      await intervene();
    };
  }

  test("is removed when the preparation job stored its result first", async () => {
    await setLimit(100_000);
    const letterId = await letter();
    afterNextUpload(drain);
    await approve(letterId);
    expect(await preparationOf(letterId)).toEqual(APPROVED);
    expect(fileProvider.keys()).toHaveLength(await storedFileCount());
  });

  test("is removed when the letter left the waiting state during preparation", async () => {
    const letterId = await letter();
    afterNextUpload(() => cancel(letterId));
    await drain();
    expect(await stateOf(letterId)).toBe("canceled");
    expect(fileProvider.keys()).toHaveLength(await storedFileCount());
  });
});

describe("approve many", () => {
  const approveManyFails = (letterIds: readonly string[], user = APPROVER) =>
    stack().http.writeErr(LetterHandlers.approveMany, { letterIds }, user);

  test("approves all letters in one go", async () => {
    await setLimit(100_000);
    const letterIds = [await preparedLetter(), await preparedLetter(), await preparedLetter()];
    const { approveMany } = LetterHandlers;
    const result = await stack().http.writeOk(approveMany, { letterIds }, APPROVER);
    expect(result).toMatchObject({ approved: 3 });
    expect(await Promise.all(letterIds.map(preparationOf))).toEqual([APPROVED, APPROVED, APPROVED]);
  });

  test("a limit that covers one letter but not all of them approves none", async () => {
    await setLimit(LETTER_PRICE + 10);
    const letterIds = [await preparedLetter(), await preparedLetter()];
    expect(await approveManyFails(letterIds)).toMatchObject({
      httpStatus: 422,
      i18nKey: LetterI18n.monthlyLimitNotCovered,
      details: { priceCents: 2 * LETTER_PRICE },
    });
    expect(await Promise.all(letterIds.map(preparationOf))).toEqual([PREPARED, PREPARED]);
  });

  test("a letter that is not prepared stops the whole selection", async () => {
    await setLimit(100_000);
    const prepared = await preparedLetter();
    expect(await approveManyFails([prepared, await letter()])).toMatchObject({
      httpStatus: 422,
      i18nKey: LetterI18n.notReadyForApproval,
      details: { count: 1 },
    });
    expect(await preparationOf(prepared)).toEqual(PREPARED);
  });

  test("an unknown or foreign letter is not found", async () => {
    await setLimit(100_000);
    const own = await preparedLetter();
    const unknown = await approveManyFails([own, crypto.randomUUID()]);
    const foreign = await approveManyFails([own], userOfNewTenant(["LetterApprover"]));
    expect([unknown.httpStatus, foreign.httpStatus]).toEqual([404, 404]);
    expect(await preparationOf(own)).toEqual(PREPARED);
  });
});

test("the budget shows limit and usage to approver and admin, not to a plain user", async () => {
  await setLimit(5_000);
  const letterId = await preparedLetter();
  const budgetFor = (user: typeof APPROVER) => stack().http.queryOk(LetterQueries.budget, {}, user);

  expect(await budgetFor(APPROVER)).toEqual({ limitCents: 5_000, usedCents: 0 });
  await approve(letterId);
  const used = { limitCents: 5_000, usedCents: LETTER_PRICE };
  expect(await budgetFor(APPROVER)).toEqual(used);
  expect(await budgetFor(SYSTEM_ADMIN)).toEqual(used);
  expect(await refusal(LetterQueries.budget, {}, colleagueOf(APPROVER, ["User"]))).toMatch(/^403 /);
});
