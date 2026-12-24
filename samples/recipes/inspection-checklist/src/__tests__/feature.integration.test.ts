// Inspection Checklist Sample: Integration Test (conditional rows, derived result, single cells)
// Proves, through real HTTP: server-enforced requiredWhen on rows and top-level fields, the
// server-authoritative inRange cell, a cell's write access on save, and that a file only lands in
// a file cell whose accept list it fits.

import { describe, expect, test } from "bun:test";
import {
  admin,
  failedCheck,
  inspector,
  measurement,
  type Row,
  useInspectionStack,
} from "./inspection-test-kit";

const { pendingPhoto, pendingDocument, createProtocol, updateProtocol, checkpointsOf, ...kit } =
  useInspectionStack();

const check = (extra: Row = {}): Row => ({ label: "Guard", kind: "check", ...extra });

type Refusal = Awaited<ReturnType<typeof kit.createError>>;
const missingFields = ({ httpStatus, code, details }: Refusal) => ({
  refusal: [httpStatus, code],
  paths: (details as { fields: { path: string }[] }).fields.map(({ path }) => path),
});
const missing = (...paths: string[]) => ({ refusal: [400, "validation_error"], paths });

describe("requiredWhen on rows", () => {
  test("a not_ok row without finding and photos is rejected with a path per cell", async () => {
    const refused = await kit.createError({ checkpoints: [check({ result: "not_ok" })] });
    expect(missingFields(refused)).toEqual(
      missing("checkpoints.0.finding", "checkpoints.0.photos"),
    );
  });

  test("a not_ok row with finding and photo is accepted", async () => {
    const row = failedCheck(await pendingPhoto());
    expect(await checkpointsOf(await createProtocol({ checkpoints: [row] }))).toEqual([row]);
  });
});

describe("inRange result", () => {
  const TOO_HIGH = { finding: "Too high" };

  test.each([
    { it: "derives not_ok above the range", row: measurement(210, TOO_HIGH), result: "not_ok" },
    { it: "derives ok inside the range", row: measurement(190), result: "ok" },
    { it: "derives ok on the lower bound", row: measurement(180), result: "ok" },
    { it: "derives ok on the upper bound", row: measurement(200), result: "ok" },
    {
      it: "never lets a client-sent ok survive a value outside the range",
      row: measurement(210, { ...TOO_HIGH, result: "ok" }),
      result: "not_ok",
    },
    { it: "keeps a manual result on a check row", row: check({ result: "ok" }), result: "ok" },
  ])("the server $it", async ({ row, result }) => {
    const photos = result === "not_ok" ? [await pendingPhoto()] : undefined;
    const protocol = await createProtocol({ checkpoints: [{ ...row, photos }] });
    expect((await checkpointsOf(protocol))[0]?.["result"]).toBe(result);
  });

  test("requiredWhen sees the derived result, not the client-sent one", async () => {
    const refused = await kit.createError({ checkpoints: [measurement(210, { result: "ok" })] });
    expect(missingFields(refused)).toEqual(
      missing("checkpoints.0.finding", "checkpoints.0.photos"),
    );
  });
});

describe("requiredWhen on top-level fields", () => {
  const WITH_CONDITION = { continuedOperation: "with_condition" };

  test("with_condition needs a condition on create and on update", async () => {
    const onCreate = await kit.createError({ checkpoints: [], ...WITH_CONDITION });
    expect(missingFields(onCreate)).toEqual(missing("condition"));

    const protocol = await createProtocol({ checkpoints: [], continuedOperation: "yes" });
    const onUpdate = await kit.updateError(protocol, WITH_CONDITION);
    expect(missingFields(onUpdate)).toEqual(missing("condition"));
    await updateProtocol(protocol, { ...WITH_CONDITION, condition: "Daylight only" });
  });

  test("an unrelated update passes when the conditional fields are unchanged", async () => {
    const condition = { ...WITH_CONDITION, condition: "Daylight only" };
    const protocol = await createProtocol({ checkpoints: [], ...condition });
    const saved = await updateProtocol(protocol, { measuringDevice: "Gauge 7" });
    expect(saved).toMatchObject({ data: { measuringDevice: "Gauge 7", ...condition } });
  });
});

describe("write access of a single cell", () => {
  // The same denial a top-level field with a write rule gets.
  const OWNERSHIP_DENIED = { httpStatus: 422, i18nKey: "errors.ownershipDenied" };
  const approvedBy = (name: string, extra: Row = {}) => ({
    checkpoints: [check({ approvedBy: name, ...extra })],
  });

  test("a user without the role cannot set the cell, on create or update", async () => {
    const onCreate = await kit.createError(approvedBy("Me"), inspector);
    expect(onCreate).toMatchObject(OWNERSHIP_DENIED);

    const protocol = await createProtocol({ checkpoints: [check()] }, inspector);
    const onUpdate = await kit.updateError(protocol, approvedBy("Me"), inspector);
    expect(onUpdate).toMatchObject(OWNERSHIP_DENIED);
    expect(await checkpointsOf(protocol)).toEqual([check()]);
  });

  test("the same user may save rows that leave the cell as it is", async () => {
    const protocol = await createProtocol(approvedBy("Boss"));
    const renamed = approvedBy("Boss", { label: "Guard fitted" });
    await updateProtocol(protocol, renamed, inspector);
    expect(await checkpointsOf(protocol)).toEqual(renamed.checkpoints);
  });

  test("changing or clearing the cell on an existing row is denied, removing the row too", async () => {
    const protocol = await createProtocol(approvedBy("Boss"));
    for (const changes of [approvedBy("Me"), { checkpoints: [check()] }, { checkpoints: [] }]) {
      const denied = await kit.updateError(protocol, changes, inspector);
      expect(denied).toMatchObject(OWNERSHIP_DENIED);
    }
    await updateProtocol(protocol, approvedBy("Me"), admin);
  });
});

describe("a file only lands in a cell it fits", () => {
  const DOES_NOT_FIT = { httpStatus: 422, code: "unprocessable" };

  test("a pdf uploaded to the loose cell is rejected in the photos cell", async () => {
    const pdf = await pendingDocument();
    const checkpoints = [{ ...failedCheck(pdf), documents: [pdf] }];
    expect(await kit.createError({ checkpoints })).toMatchObject(DOES_NOT_FIT);
  });

  test("a pdf is accepted where it was uploaded, moving it to the photos cell is rejected", async () => {
    const pdf = await pendingDocument();
    const checkpoints = [check({ documents: [pdf] })];
    const protocol = await createProtocol({ checkpoints });
    expect(await checkpointsOf(protocol)).toEqual(checkpoints);
    const moved = await kit.updateError(protocol, { checkpoints: [failedCheck(pdf)] });
    expect(moved).toMatchObject(DOES_NOT_FIT);
  });
});
