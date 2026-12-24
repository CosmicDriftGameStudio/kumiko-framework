// Own file: tenant destroy erases keys process-wide, so these tests must not share a KMS with the
// webhook tests.

import { beforeEach, describe, expect, test } from "bun:test";
import { configuredPiiSubjectKms, PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-framework/crypto";
import { createTenantDb, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { ComplianceProfileHandlers } from "../../compliance-profiles/index.ts";
import { seedTenant } from "../../tenant/seeding.ts";
import {
  driveDestructionToCompletion,
  seedDestroyingTenant,
} from "../../tenant-lifecycle/testing.ts";
import { whatsappMessageAggregateId } from "../aggregate-id.ts";
import { createChannelWhatsappFeature } from "../feature.ts";
import { runWhatsappRetention, whatsappRetentionCursorTable } from "../retention.ts";
import { metaStatus } from "../testing.ts";
import {
  type Business,
  RETENTION_DAYS,
  SENDER,
  textFromSender,
  whatsappSuite,
} from "./whatsapp-stage.ts";

const { stack, newBusiness } = whatsappSuite();

let business: Business;
beforeEach(async () => {
  business = await newBusiness();
});

const receiveMessage = (wamid: string) => business.receive({ messages: [textFromSender(wamid)] });
const senderOf = async (wamid: string) => (await business.readMessage(wamid)).from;

/** The number of streams the retention run erases that many days from now. */
async function erasedAfter(days: number): Promise<number> {
  const { streamsErased } = await runWhatsappRetention({
    db: createTenantDb({ db: stack.db, tenantId: business.tenantId, mode: "tenant" }),
    retentionDays: RETENTION_DAYS,
    now: getTemporal()
      .Now.instant()
      .add({ hours: days * 24 }),
  });
  return streamsErased;
}

describe("channel-whatsapp retention", () => {
  test("the retention job is registered only with eventRetentionDays, which must be positive", () => {
    const jobsOf = (eventRetentionDays?: number) =>
      Object.keys(createChannelWhatsappFeature({ eventRetentionDays }).jobs);
    expect(Object.keys(createChannelWhatsappFeature({}).jobs)).not.toContain(
      "whatsapp-event-retention",
    );
    expect(jobsOf(RETENTION_DAYS)).toContain("whatsapp-event-retention");
    expect(() => jobsOf(0)).toThrow("eventRetentionDays");
  });

  test("retention keeps streams younger than 30 days readable", async () => {
    await receiveMessage("wamid.YOUNG");
    expect(await erasedAfter(1)).toBe(0);
    expect(await senderOf("wamid.YOUNG")).toBe(`+${SENDER}`);
  });

  test("retention erases the record keys of message and status streams older than 30 days", async () => {
    await business.receive({
      messages: [textFromSender("wamid.OLD")],
      statuses: [metaStatus({ wamid: "wamid.OLD", status: "delivered", recipient: SENDER })],
    });
    expect(await erasedAfter(31)).toBe(2);
    expect(await business.readMessage("wamid.OLD")).toMatchObject({
      from: PII_ERASED_SENTINEL,
      text: PII_ERASED_SENTINEL,
    });
    expect((await business.readStatus("wamid.OLD", "delivered")).recipient).toBe(
      PII_ERASED_SENTINEL,
    );
    expect(await erasedAfter(31)).toBe(0);
  });

  test("the stream key is per stream, not the tenant key", async () => {
    await receiveMessage("wamid.ONE");
    await receiveMessage("wamid.TWO");
    const id = whatsappMessageAggregateId(business.tenantId, "wamid.ONE");
    await configuredPiiSubjectKms()?.eraseKey(
      { kind: "record", entity: "whatsapp-message", id },
      { requestId: "test" },
    );
    expect(await senderOf("wamid.ONE")).toBe(PII_ERASED_SENTINEL);
    expect(await senderOf("wamid.TWO")).toBe(`+${SENDER}`);
  });

  test("tenant destroy erases every whatsapp stream key and the cursor row", async () => {
    const { tenantId, admin } = business;
    const cursors = () => selectMany(stack.db, whatsappRetentionCursorTable, { tenantId });
    await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
    const profile = { profileKey: "eu-dsgvo" };
    await stack.http.writeOk(ComplianceProfileHandlers.setProfile, profile, admin);
    await receiveMessage("wamid.BEFORE");
    await erasedAfter(31);
    await receiveMessage("wamid.AFTER");
    expect(await cursors()).toHaveLength(1);
    expect(await senderOf("wamid.AFTER")).toBe(`+${SENDER}`);

    await seedDestroyingTenant(stack, tenantId);
    expect(await driveDestructionToCompletion(stack, stack.db, tenantId)).toBe("destroyed");
    expect(await senderOf("wamid.AFTER")).toBe(PII_ERASED_SENTINEL);
    expect(await cursors()).toEqual([]);
  });
});
