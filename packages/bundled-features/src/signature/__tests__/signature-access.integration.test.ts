// The `access` option replaces the default roles on the signed-in handlers and queries: an app
// that never hands out TenantMember mounts the feature with its own role.
import { expect, test } from "bun:test";
import {
  colleagueOf,
  outcomeOf,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { SignatureHandlers, SignatureQueries } from "../web/constants.ts";
import { signatureApp, signaturesOf } from "./signature-stage.ts";

const stack = setupTestStackForSuite(() => signatureApp({ access: { roles: ["CustomRole"] } }));

test("only the configured role creates and reads requests", async () => {
  const custom = signaturesOf(stack, userOfNewTenant(["CustomRole"]));
  const { requestId, signerIds } = await custom.request(["Ada"]);
  const member = {
    ...colleagueOf(custom.user, ["TenantMember"]),
    claims: { team: "team-a" },
  };
  const filters = [{ field: "requestId", op: "eq", value: requestId }];
  const reads: [string, object, object][] = [
    [SignatureQueries.list, {}, { rows: [{ id: requestId }] }],
    [SignatureQueries.detail, { id: requestId }, { id: requestId }],
    [SignatureQueries.signerList, { filters }, { rows: [{ id: signerIds[0] }] }],
  ];
  for (const [query, payload, answer] of reads) {
    expect(await stack.http.queryOk(query, payload, custom.user)).toMatchObject(answer);
    const refused = await stack.http.query(query, payload, member);
    expect(await outcomeOf(refused)).toBe("403 access_denied");
  }
  const payload = await custom.requestPayload();
  const refused = await stack.http.write(SignatureHandlers.request, payload, member);
  expect(await outcomeOf(refused)).toBe("403 access_denied");
  expect((await custom.list()).rows).toHaveLength(1);
});
