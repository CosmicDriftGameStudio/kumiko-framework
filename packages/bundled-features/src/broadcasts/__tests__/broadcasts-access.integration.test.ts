// Who may do what: a team leader may do nothing, nobody submits something no one may approve, and the probe stays out of the numbers.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { BroadcastErrors, BroadcastHandlers, BroadcastQueries } from "../constants.ts";
import { firstTenantId, type Operator, sampleContent, seedOperator } from "./broadcasts-harness.ts";
import {
  appEntriesOf,
  deliverQueuedMails,
  detailOf,
  newMember,
  resetSendState,
  type SendStack,
  sentMails,
  setupSendStack,
} from "./broadcasts-send-harness.ts";

let send: SendStack;
let first: Operator;

beforeAll(async () => {
  send = await setupSendStack();
  first = await seedOperator(send.stack, "Anna Betrieb");
});

afterAll(async () => {
  await send.stack.cleanup();
});

beforeEach(resetSendState);

const draftBy = async (as: Operator): Promise<string> =>
  (await send.stack.http.writeOk<{ id: string }>(BroadcastHandlers.create, sampleContent, as)).id;

describe("a team leader may do nothing", () => {
  const leader = createTestUser({ id: 8199, tenantId: firstTenantId, roles: ["TenantAdmin"] });

  test("every handler and every query refuses the call, with a valid payload", async () => {
    const id = await draftBy(first);
    const payload = {
      ...sampleContent,
      id,
      version: 1,
      reason: "Falscher Termin",
      note: "Bitte ändern",
      expectedCount: 0,
    };
    for (const name of Object.values(BroadcastHandlers)) {
      const refused = await send.stack.http.writeErr(name, payload, leader);
      expect(refused.code, name).not.toBe("validation_error");
      expect(refused.httpStatus, name).toBe(403);
    }
    for (const name of Object.values(BroadcastQueries)) {
      const refused = await send.stack.http.queryErr(name, payload, leader);
      expect(refused.code, name).not.toBe("validation_error");
      expect(refused.httpStatus, name).toBe(403);
    }
  });
});

describe("submitting needs someone who may approve", () => {
  test("alone, the submit is refused and says why", async () => {
    await newMember(send, firstTenantId);
    const id = await draftBy(first);
    const draft = await detailOf(send, id, first);
    const refused = await send.stack.http.writeErr(
      BroadcastHandlers.submit,
      { id, version: draft.version },
      first,
    );
    expect(refused.i18nKey).toBe(`broadcasts.errors.${BroadcastErrors.needsSecondAdmin}`);
  });

  test("a second person who changed the text last does not count, a third one does", async () => {
    await newMember(send, firstTenantId);
    const second = await seedOperator(send.stack, "Ben Betrieb");
    const id = await draftBy(first);
    const draft = await detailOf(send, id, first);
    await send.stack.http.writeOk(
      BroadcastHandlers.change,
      { ...sampleContent, id, version: draft.version, subject: "Wartung am Sonntag" },
      second,
    );
    const changed = await detailOf(send, id, first);
    await send.stack.http.writeErr(
      BroadcastHandlers.submit,
      { id, version: changed.version },
      first,
    );

    await seedOperator(send.stack, "Cora Betrieb");
    await send.stack.http.writeOk(
      BroadcastHandlers.submit,
      { id, version: changed.version },
      first,
    );
  });
});

describe("the probe", () => {
  test("goes to the caller only, says it is a test, and is not part of the numbers", async () => {
    const second = await seedOperator(send.stack, "Dora Betrieb");
    const member = await newMember(send, firstTenantId);
    const id = await draftBy(second);
    await send.stack.http.writeOk(BroadcastHandlers.probe, { id }, second);
    await deliverQueuedMails(send);

    expect(sentMails).toEqual([`${second.id}@mail.test`]);
    expect(await appEntriesOf(send, member)).toHaveLength(0);
    const entries = await appEntriesOf(send, second.id);
    expect(JSON.stringify(entries)).toContain("Test: ");
    const detail = await detailOf(send, id, second);
    expect(Object.values(detail.sums ?? {}).reduce((total, n) => total + n, 0)).toBe(0);
  });
});
