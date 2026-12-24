// Inspection Checklist Sample: Integration Test (photos in a row, create-from-plan)
// Proves, through real HTTP: pending upload with `subField`, binding under the embedded
// field name, read access, tenant isolation, disposal and copying rows from a plan.

import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import {
  admin,
  CREATE_FROM_PLAN,
  failedCheck,
  otherTenantAdmin,
  PLAN_CREATE,
  useInspectionStack,
  viewer,
} from "./inspection-test-kit";

const { stack, upload, pendingPhoto, fileStatus, createProtocol, ...kit } = useInspectionStack();

const protocolWith = (...photos: string[]) =>
  createProtocol({ checkpoints: [failedCheck(...photos)] });
const storedFile = async (id: string) => (await selectMany(stack.db, fileRefsTable, { id }))[0];

describe("photos inside a row", () => {
  test("a pending upload is bound to the protocol under the top-level field name", async () => {
    const photo = await pendingPhoto();
    const { id: entityId } = await protocolWith(photo);
    const bound = { entityType: "inspection-protocol", entityId, fieldName: "checkpoints" };
    expect(await storedFile(photo)).toMatchObject(bound);
  });

  test("reads: owner 200, other tenant 404, same tenant without read access denied", async () => {
    const photo = await pendingPhoto();
    await protocolWith(photo);
    expect(await fileStatus(photo, admin)).toBe(200);
    expect(await fileStatus(photo, otherTenantAdmin)).toBe(404);
    expect(await fileStatus(photo, viewer)).toBe(404);
  });

  test("an upload against an existing record binds the file at once", async () => {
    const { id: entityId } = await createProtocol({
      checkpoints: [{ label: "Guard", kind: "check" }],
    });
    const target = { entityId, fieldName: "checkpoints" };
    const { status, id } = await upload(admin, { ...target, subField: "photos" });
    expect(status).toBe(201);
    expect(await storedFile(id)).toMatchObject(target);
  });

  test("file ids from another tenant or another protocol are rejected", async () => {
    const foreign = await pendingPhoto(otherTenantAdmin);
    const taken = await pendingPhoto();
    await protocolWith(taken);
    for (const photo of [foreign, taken]) {
      const refused = await kit.createError({ checkpoints: [failedCheck(photo)] });
      expect(refused).toMatchObject({ httpStatus: 400, code: "validation_error" });
    }
  });

  test("removing a photo from a row disposes its file", async () => {
    const keep = await pendingPhoto();
    const drop = await pendingPhoto();
    const protocol = await protocolWith(keep, drop);
    await kit.updateProtocol(protocol, { checkpoints: [failedCheck(keep)] });
    expect(await fileStatus(keep)).toBe(200);
    expect(await fileStatus(drop)).toBe(404);
  });

  test.each(["label", "a.b", "../x"])(
    "a subField that is not a file sub-field or not a plain name is a 400: %s",
    async (subField) => {
      expect((await upload(admin, { fieldName: "checkpoints", subField })).status).toBe(400);
    },
  );
});

test("create-from-plan copies label, kind and limits and leaves the result empty", async () => {
  const checkpoints = [
    { label: "Guard fitted", kind: "check" },
    { label: "Pressure", kind: "measurement", min: 180, max: 200 },
  ];
  const plan = await stack.http.writeOk<{ id: string }>(
    PLAN_CREATE,
    { name: "Monthly pump check", checkpoints },
    admin,
  );
  const protocol = await stack.http.writeOk<{ id: string }>(
    CREATE_FROM_PLAN,
    { planId: plan.id },
    admin,
  );
  expect(await kit.checkpointsOf(protocol)).toEqual(checkpoints);
});
