import { beforeEach, describe, expect, test } from "bun:test";
import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import { createSystemUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { deleteRows } from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { Account } from "../../__tests__/account-stage.ts";
import { createComplianceProfilesFeature } from "../../compliance-profiles/feature.ts";
import { adminOf } from "../../delivery/__tests__/delivery-stage.ts";
import { wasWithdrawn } from "../../delivery/delivery-withdrawal.ts";
import { deliveryWithdrawalsTable } from "../../delivery/tables.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { updateTenantViaEventStore } from "../../tenant/testing.ts";
import { createTenantLifecycleFeature } from "../../tenant-lifecycle/feature.ts";
import { runTenantDestructionSweep } from "../../tenant-lifecycle/run-tenant-destroy.ts";
import {
  broadcastRecipientDeleteHook,
  broadcastRecipientExportHook,
} from "../../user-data-rights-defaults/hooks/broadcast-recipient.userdata-hook.ts";
import {
  BroadcastQueries,
  BroadcastState,
  broadcastSubjectKey,
  RecipientState,
} from "../constants.ts";
import { broadcastRecipientsTable } from "../tables.ts";
import { BERGER, broadcastStage, NORTH, ONCE, ONLY_IN_APP, sums } from "./broadcasts-stage.ts";

const stage = broadcastStage([createComplianceProfilesFeature(), createTenantLifecycleFeature()]);
const { stack, approved, detail, minutes, received, stop, resume } = stage;

let lea: Account;
let max: Account;
beforeEach(async () => {
  lea = await stage.member(BERGER);
  max = await stage.member(NORTH);
});

describe("a stop catches every mail that is not sent yet", () => {
  test("mails queued in both tenants: nobody gets one, and all count as stopped", async () => {
    const id = await approved();
    await stage.handOverAll();
    expect(await Promise.all([lea, max].map(stage.mailLogOf))).toEqual([["queued"], ["queued"]]);
    // Queued mails still wait, so the broadcast must not read as finished.
    expect((await detail(id)).state).toBe(BroadcastState.sending);

    await stop(id);
    await minutes(1);
    expect(await received(lea, max)).toEqual([ONLY_IN_APP, ONLY_IN_APP]);
    for (const person of [lea, max]) {
      expect(await stage.mailLogOf(person)).toContain("skipped:withdrawn");
    }
    expect(await detail(id)).toMatchObject({
      state: BroadcastState.stopped,
      sums: sums({ stopped: 2 }),
      resultText: "0 sent, 2 stopped",
      versionText: "Approved text. It can no longer be changed.",
    });

    await resume(id);
    await minutes(2);
    expect(await received(lea, max)).toEqual([ONCE, ONCE]);
  });

  test("between reading the state and handing over, that person is held back", async () => {
    const id = await approved();
    const reached: unknown[] = [];
    stage.handOver.before = async (userId) => {
      reached.push(userId);
      delete stage.handOver.before;
      await stop(id);
    };
    await stage.handOverAll([BERGER]);
    await stage.sendQueuedMails();
    expect(reached).toEqual([lea.id]);
    expect(stage.mailsTo(lea)).toEqual([]);
    expect((await detail(id)).state).toBe(BroadcastState.stopped);
  });

  test("a job of the round before a resume leaves the person waiting for one mail", async () => {
    const id = await approved();
    stage.handOver.before = async () => {
      delete stage.handOver.before;
      await stop(id);
      await resume(id);
    };
    await stage.handOverAll([BERGER]);
    expect(stage.handOver).toEqual({});
    expect(await stage.recipientsOf({ broadcastId: id, userId: lea.id })).toMatchObject([
      { state: RecipientState.waiting },
    ]);
    await minutes(2);
    expect(stage.mailsTo(lea)).toHaveLength(1);
  });

  // A broadcast carries a proof entry, so the delivery never collects it; the collection job asks
  // the same question before it sends an item, so it is answered here directly.
  test("it writes one withdrawal on the platform tenant, seen in every tenant", async () => {
    const id = await approved();
    const queuedAt = Date.now() - 60_000;
    const withdrawn = (tenantId = BERGER, round = 1) =>
      wasWithdrawn(stack.db, tenantId, broadcastSubjectKey(id, round), queuedAt);
    expect(await withdrawn()).toBe(false);
    await stop(id);
    expect([await withdrawn(), await withdrawn(NORTH), await withdrawn(BERGER, 2)]).toEqual([
      true,
      true,
      false,
    ]);
    const subjectKey = broadcastSubjectKey(id, 1);
    expect(await selectMany(stack.db, deliveryWithdrawalsTable, { subjectKey })).toMatchObject([
      { tenantId: SYSTEM_TENANT_ID },
    ]);
  });

  test("another caller cannot withdraw a subject key with the prefix broadcast:", async () => {
    const withdraw = (subjectKey: string) =>
      stack.dispatcher.write("delivery:write:withdraw", { subjectKey }, createSystemUser(BERGER));
    expect(await withdraw("broadcast:someone-elses")).toMatchObject({
      isSuccess: false,
      error: { code: "validation_error", details: { fields: [{ path: "subjectKey" }] } },
    });
    expect((await withdraw("someone-elses")).isSuccess).toBe(true);
  });
});

describe("the numbers of a message stay", () => {
  test("after a stop, when a tenant is closed and then deleted", async () => {
    const id = await approved();
    await stop(id);
    const stopped = await detail(id);
    expect(stopped.sums).toEqual(sums({ stopped: 2 }));
    await stage.closeTenant(NORTH);
    expect((await detail(id)).sums).toEqual(stopped.sums);
    await deleteRows(
      stack.db,
      tenantTable,
      { id: NORTH },
      { projectionOnly: "test removes the closed tenant" },
    );
    expect((await detail(id)).sums).toEqual(stopped.sums);
  });

  async function sentToBoth() {
    const id = await approved();
    await minutes(2);
    const before = await detail(id);
    expect(before).toMatchObject({ state: BroadcastState.done, sums: sums({ sent: 2 }) });
    return { id, before };
  }

  test("when a person is forgotten; the export names only their own rows", async () => {
    const { id, before } = await sentToBoth();
    const ofLea = {
      db: createTenantDb({ db: stack.db, tenantId: BERGER, mode: "tenant" }),
      registry: stack.registry,
      tenantId: BERGER,
      userId: lea.id,
    };
    expect((await broadcastRecipientExportHook(ofLea))?.rows).toEqual([
      { broadcastId: id, createdAt: expect.anything(), state: expect.any(String) },
    ]);
    await broadcastRecipientDeleteHook(ofLea, "delete");

    expect(await detail(id)).toEqual(before);
    expect(await stage.recipientsOf({ userId: lea.id })).toEqual([]);
    expect(await stage.recipientsOf({ userId: max.id })).toHaveLength(1);
    expect(await broadcastRecipientExportHook(ofLea)).toBeNull();
  });

  test("when a tenant is destroyed; its rows name nobody, other tenants keep theirs", async () => {
    const { id, before } = await sentToBoth();
    await stack.http.writeOk(
      "compliance-profiles:write:set-profile",
      { profileKey: "eu-dsgvo" },
      adminOf(lea),
    );
    await updateTenantViaEventStore(stack.db, BERGER, { status: "destroying" });
    const now = Temporal.Now.instant().add({ hours: 24 * 3650 });
    const statusOfBerger = async () =>
      (await selectMany<{ status: string }>(stack.db, tenantTable, { id: BERGER }))[0]?.status;
    for (let sweep = 0; sweep < 20 && (await statusOfBerger()) === "destroying"; sweep += 1) {
      await runTenantDestructionSweep({ db: stack.db, registry: stack.registry, now });
    }

    expect(await statusOfBerger()).toBe("destroyed");
    expect(await stage.recipientsOf({ userId: lea.id })).toEqual([]);
    expect(await stage.recipientsOf({ broadcastId: id, tenantId: BERGER })).toMatchObject([
      { result: "sent" },
    ]);
    expect(await stage.recipientsOf({ tenantId: NORTH })).toMatchObject([
      { userId: max.id, result: null },
    ]);
    expect(await detail(id)).toEqual(before);

    // The destroyed tenant keeps its row; a recipient of a tenant without any row is the gone case.
    await updateMany(
      stack.db,
      broadcastRecipientsTable,
      { tenantId: crypto.randomUUID() },
      { broadcastId: id, tenantId: BERGER },
    );
    const { rows } = await stack.http.queryOk<{ rows: { tenantName: string }[] }>(
      BroadcastQueries.recipients,
      { id },
      stage.crew.ben,
    );
    expect(rows.map((row) => row.tenantName).sort()).toEqual(["Deleted team", "Verwaltung Nord"]);
  });
});
