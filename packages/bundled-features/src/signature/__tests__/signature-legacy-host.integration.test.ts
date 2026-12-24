// Requests stored before the host gate have no host in their created event; legacyHostOf supplies
// it while the events are replayed, the stored events stay unchanged.
import { expect, test } from "bun:test";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import {
  colleagueOf,
  setupTestStackForSuite,
  storedEvents,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { SignatureHost } from "../options.ts";
import { signatureApp, signaturesOf } from "./signature-stage.ts";

// What legacyHostOf answers per subject, and the subjects it was asked for.
const legacyHosts = new Map<string, SignatureHost>();
const asked: string[] = [];

const stack = setupTestStackForSuite(() =>
  signatureApp({
    legacyHostOf: async ({ subjectType, subjectId }) => {
      asked.push(`${subjectType} ${subjectId}`);
      return legacyHosts.get(subjectId);
    },
  }),
);

test("a rebuild asks for the host of old requests only and takes only leases", async () => {
  const { lease, storedRequest, user } = signaturesOf(stack);
  const hostId = await lease("team-a");
  const host = { hostType: "lease", hostId };

  async function storedOnlyAsEvent(
    subjectId: string,
    eventVersion: number,
    ownHost?: SignatureHost,
  ) {
    const aggregateId = crypto.randomUUID();
    await append(stack.db, {
      aggregateId,
      aggregateType: "signatureRequest",
      tenantId: user.tenantId,
      expectedVersion: 0,
      type: "signatureRequest.created",
      eventVersion,
      payload: {
        documentFileId: crypto.randomUUID(),
        documentSha256: "0".repeat(64),
        title: "Rental agreement",
        level: "simple",
        subjectType: "leaseContract",
        subjectId,
        status: "open",
        expiresAt: "2099-01-01T00:00:00Z",
        ...ownHost,
      },
      metadata: { userId: user.id, requestId: `legacy:${aggregateId}` },
    });
    return aggregateId;
  }
  legacyHosts.set("known", host).set("wrong-type", { hostType: "fileRef", hostId });
  legacyHosts.set("has-host", { hostType: "lease", hostId: "other" });
  const known = await storedOnlyAsEvent("known", 1);
  const unknown = await storedOnlyAsEvent("unknown", 1);
  const wrongType = await storedOnlyAsEvent("wrong-type", 1);
  const oldWithHost = await storedOnlyAsEvent("has-host", 1, host);
  const current = await storedOnlyAsEvent("has-host", 2, host);
  const eventsBefore = await storedEvents(stack.db, { tenantId: user.tenantId });

  const { db, registry } = stack;
  await rebuildProjection("signature:projection:signature-request-entity", { db, registry });

  expect(asked).toEqual([
    "leaseContract known",
    "leaseContract unknown",
    "leaseContract wrong-type",
  ]);
  const noHost = { hostType: null, hostId: null };
  expect(await storedRequest(known)).toMatchObject(host);
  expect(await storedRequest(unknown)).toMatchObject(noHost);
  expect(await storedRequest(wrongType)).toMatchObject(noHost);
  expect(await storedRequest(oldWithHost)).toMatchObject(host);
  expect(await storedRequest(current)).toMatchObject(host);
  const member = { ...colleagueOf(user, ["TenantMember"]), claims: { team: "team-a" } };
  const { rows } = await signaturesOf(stack, member).list();
  expect(rows.map(({ id }) => id).sort()).toEqual([known, oldWithHost, current].sort());
  expect(await storedEvents(stack.db, { tenantId: user.tenantId })).toEqual(eventsBefore);
});
