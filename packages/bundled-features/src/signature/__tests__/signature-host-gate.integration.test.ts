// A request is visible and workable only while its host row is readable through the host entity's
// own `access.read`; everything else answers like a missing record.
import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  outcomeOf,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { SignatureHandlers, SignatureQueries } from "../web/constants.ts";
import { DRAWN, deliveries, type Page, signatureApp, signaturesOf } from "./signature-stage.ts";

const stack = setupTestStackForSuite(() => signatureApp());
const idsOf = ({ rows }: Page) => rows.map(({ id }) => id).sort();

/** A tenant with a lease per team, a member of each team and an admin who reads both leases. */
async function twoTeams() {
  const admin = userOfNewTenant();
  const memberOf = (team: string): SessionUser => ({
    ...colleagueOf(admin, ["TenantMember"]),
    claims: { team },
  });
  const [all, teamA, teamB] = [
    signaturesOf(stack, admin),
    signaturesOf(stack, memberOf("team-a")),
    signaturesOf(stack, memberOf("team-b")),
  ];
  const leaseA = await all.lease("team-a");
  const leaseB = await all.lease("team-b");
  const requestIds = async (count: number, hostId: string, signatures: typeof all) => {
    const ids: string[] = [];
    while (ids.length < count) ids.push((await signatures.request(["Ada"], { hostId })).requestId);
    return ids.sort();
  };
  return {
    all,
    teamA,
    teamB,
    leaseA,
    leaseB,
    requestsOnA: (count: number) => requestIds(count, leaseA, teamA),
    requestsOnB: (count: number) => requestIds(count, leaseB, all),
  };
}

describe("creating a request", () => {
  test("needs a readable host of an allowed type and a readable document", async () => {
    const { all, leaseA, leaseB, requestsOnA, teamA, teamB } = await twoTeams();
    const created = await requestsOnA(1);
    const creating = async (options: object) =>
      teamA.outcome(SignatureHandlers.request, await teamA.requestPayload(options));
    expect(await creating({ hostId: leaseB })).toBe("404 signature_request_not_found");
    expect(await creating({ hostId: leaseA, hostType: "fileRef" })).toBe(
      "404 signature_request_not_found",
    );
    expect(await creating({ hostId: leaseA, hostType: "contract" })).toBe(
      "404 signature_request_not_found",
    );
    // The upload of a colleague that is not attached to anything; refused like an unknown file.
    const documentFileId = await teamB.upload();
    const refused = await creating({ hostId: leaseA, documentFileId });
    expect(refused).toBe("422 document_not_a_pdf");
    expect(idsOf(await all.list())).toEqual(created);
  });
});

describe("the list of requests", () => {
  test("holds, counts, groups and pages only those on readable hosts", async () => {
    const { all, requestsOnA, requestsOnB, teamA, teamB } = await twoTeams();
    const onA = await requestsOnA(2);
    const onB = await requestsOnB(1);
    const byStatus = { aggregate: { groupBy: "status" } };
    const listed = async ({ list }: typeof all) => {
      const page = await list({ totalCount: true });
      return { ids: idsOf(page), total: page.total, ...(await list(byStatus)) };
    };
    const groups = (count: number) => [expect.objectContaining({ key: "open", count })];
    expect(await listed(teamA)).toMatchObject({ ids: onA, total: 2, groups: groups(2) });
    expect(await listed(teamB)).toMatchObject({ ids: onB, total: 1, groups: groups(1) });
    const everything = { ids: [...onA, ...onB].sort(), total: 3, groups: groups(3) };
    expect(await listed(all)).toMatchObject(everything);

    const secondPage = await teamA.list({ offset: 1, totalCount: true });
    expect(secondPage).toMatchObject({ rows: [expect.anything()], total: 2 });
    const noRows = await teamA.list({ limit: 0, totalCount: true });
    expect(noRows).toMatchObject({ rows: [], nextCursor: null, total: 2 });
  });

  test("stays restricted whatever it is filtered by", async () => {
    const { leaseA, leaseB, requestsOnA, requestsOnB, teamA, teamB } = await twoTeams();
    const onA = await requestsOnA(1);
    const onB = await requestsOnB(1);
    const found = async (field: string, op: "eq" | "in", value: unknown) => {
      const filters = { filters: [{ field, op, value }] };
      return [idsOf(await teamA.list(filters)), idsOf(await teamB.list(filters))];
    };
    expect(await found("subjectId", "eq", "handover")).toEqual([onA, onB]);
    expect(await found("subjectId", "in", ["handover", "other"])).toEqual([onA, onB]);
    expect(await found("hostId", "in", [leaseA, leaseB])).toEqual([onA, onB]);
    expect(await found("hostId", "eq", leaseA)).toEqual([onA, []]);
    expect(await found("hostId", "eq", leaseB)).toEqual([[], onB]);
  });

  test("reaches every own request by cursor and never names a foreign one", async () => {
    const { requestsOnA, requestsOnB, teamA } = await twoTeams();
    const own = await requestsOnA(3);
    const foreign = await requestsOnB(3);
    const pagesOf = async (query: object) => {
      const pages: Page[] = [await teamA.list(query)];
      let cursor = pages[0]?.nextCursor;
      while (cursor && pages.length < 10) {
        const page: Page = await teamA.list({ ...query, cursor });
        pages.push(page);
        cursor = page.nextCursor;
      }
      return pages;
    };
    const byTwo = await pagesOf({ limit: 2 });
    const byDeadline = await pagesOf({ limit: 1, sort: "expiresAt", sortDirection: "asc" });
    expect(byTwo.map(({ rows }) => rows.length)).toEqual([2, 1]);
    for (const pages of [byTwo, byDeadline]) {
      expect(pages.flatMap(({ rows }) => rows.map(({ id }) => id)).sort()).toEqual(own);
      expect(pages.at(-1)?.nextCursor).toBeNull();
      const cursors = pages.flatMap(({ nextCursor }) => nextCursor ?? []);
      expect(cursors.length).toBeGreaterThan(0);
      const decoded = cursors.map((cursor) => Buffer.from(cursor, "base64url").toString("latin1"));
      const sent = JSON.stringify([pages, decoded]);
      expect(foreign.filter((id) => sent.includes(id))).toEqual([]);
    }
  });
});

describe("a single request", () => {
  test("is there for the team of its host only, and so are its signers", async () => {
    const { all, requestsOnA, teamA, teamB } = await twoTeams();
    const [id = ""] = await requestsOnA(1);
    const detail = ({ user }: typeof all) =>
      stack.http.queryOk(SignatureQueries.detail, { id }, user);
    expect(await detail(teamA)).toMatchObject({ id });
    expect(await detail(teamB)).toBeNull();
    expect((await teamA.signersOf(id)).rows).toHaveLength(1);
    expect((await teamB.signersOf(id)).rows).toEqual([]);
    expect((await teamB.signersOf("not-a-uuid")).rows).toEqual([]);
    for (const { user } of [teamA, all]) {
      const unfiltered = await stack.http.query(SignatureQueries.signerList, {}, user);
      expect(await outcomeOf(unfiltered)).toBe("403 access_denied");
    }
  });

  test("cannot be worked on without its host, not even by a DPO", async () => {
    const { all, leaseA, teamA, teamB } = await twoTeams();
    const { requestId, signerIds } = await teamA.request(["Ada"], { hostId: leaseA });
    const [signerId] = signerIds;
    const before = [await all.storedRequest(requestId), await all.storedSigner(signerId)];
    const officer = signaturesOf(stack, colleagueOf(all.user, ["DataProtectionOfficer"]));
    const { cancel, forgetSigner, issueLink, revokeLink, signInPerson } = SignatureHandlers;
    const image = { signerId, imagePngBase64: DRAWN };
    expect(await teamB.outcome(signInPerson, image)).toBe("404 signer_not_found");
    expect(await teamB.outcome(issueLink, { signerId })).toBe("404 signer_not_found");
    expect(await teamB.outcome(revokeLink, { signerId })).toBe("404 signer_not_found");
    expect(await teamB.outcome(cancel, { requestId })).toBe("404 signature_request_not_found");
    expect(await officer.outcome(forgetSigner, { signerId })).toBe("404 signer_not_found");
    const after = [await all.storedRequest(requestId), await all.storedSigner(signerId)];
    expect(after).toEqual(before);
    expect(after).toMatchObject([{ status: "open" }, { status: "pending", version: 1 }]);
    expect(deliveries.has(signerId)).toBe(false);

    expect(await teamA.outcome(issueLink, { signerId })).toBe("200");
    expect(deliveries.has(signerId)).toBe(true);
  });

  test("follows its host to another team and disappears with it", async () => {
    const { all, leaseA, requestsOnA, teamA, teamB } = await twoTeams();
    const onA = await requestsOnA(1);
    expect(idsOf(await teamA.list())).toEqual(onA);
    expect(await all.moveLease(leaseA, "team-b")).toMatchObject({ isSuccess: true });
    expect(idsOf(await teamA.list())).toEqual([]);
    expect(idsOf(await teamB.list())).toEqual(onA);
    expect(await all.deleteLease(leaseA)).toMatchObject({ isSuccess: true });
    expect(idsOf(await teamB.list())).toEqual([]);
  });
});
