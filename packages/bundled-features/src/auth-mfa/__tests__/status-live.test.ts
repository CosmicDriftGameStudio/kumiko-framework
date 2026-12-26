import { expect, test } from "bun:test";
import { mfaStatusQuery } from "../handlers/status.query.ts";

test("the status query goes live on the e-mail factor, not only the authenticator", () => {
  expect(mfaStatusQuery.liveEntities).toEqual(["user-mfa-email"]);
});
