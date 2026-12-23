import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  createContact,
  createDeletedKeepsake,
  fileStatusFor,
  ownerOf,
  REBIND,
  REBIND_JOB,
  rebindAs,
  setupRebindStack,
  tenant,
  uploadBoundFile,
  users,
} from "./rebind-file-ref-fixture.ts";

let stack: TestStack;

beforeAll(async () => {
  stack = await setupRebindStack();
});
afterAll(() => stack.cleanup());

async function uploadWithContact() {
  const upload = await uploadBoundFile(stack);
  return { ...upload, contactId: await createContact(stack) };
}

async function dispatchRebind(payload: Record<string, unknown>) {
  await stack.jobRunner?.dispatch(REBIND_JOB, { tenantId: tenant, ...payload });
}

const boundTo = async (fileRefId: string) => (await ownerOf(stack, fileRefId)).entityId;

const detail = <Row>(entity: "contact" | "upload", id: string) =>
  stack.http.queryOk<Row>(`rebind-probe:query:${entity}:detail`, { id }, users.clerk);

describe("rebindFileRef", () => {
  test("moves a bound upload onto the contact's file field, and again is a no-op", async () => {
    const { fileRefId, uploadId, contactId } = await uploadWithContact();
    expect(await ownerOf(stack, fileRefId)).toEqual({
      entityType: "upload",
      entityId: uploadId,
      fieldName: "file",
    });

    expect(await rebindAs(stack, users.clerk, { fileRefId, uploadId, contactId })).toBe("rebound");
    expect(await ownerOf(stack, fileRefId)).toEqual({
      entityType: "contact",
      entityId: contactId,
      fieldName: "doc",
    });
    expect(await rebindAs(stack, users.clerk, { fileRefId, uploadId, contactId })).toBe("rebound");
  });

  test("a system job may move the file without the caller checks", async () => {
    const { fileRefId, uploadId, contactId } = await uploadWithContact();

    await dispatchRebind({ fileRefId, uploadId, contactId });
    await stack.drainJobs();

    expect(await boundTo(fileRefId)).toBe(contactId);
  });

  test("the contact takes the file over: it saves the ref, its readers get the file, and the upload no longer disposes of it", async () => {
    const { fileRefId, uploadId, contactId } = await uploadWithContact();
    expect(await fileStatusFor(stack, users.contactEditor, fileRefId)).toBe(404);

    expect(await rebindAs(stack, users.clerk, { fileRefId, uploadId, contactId })).toBe("rebound");
    const contact = await detail<{ version: number }>("contact", contactId);
    await stack.http.writeOk(
      "rebind-probe:write:contact:update",
      { id: contactId, version: contact.version, changes: { doc: fileRefId } },
      users.clerk,
    );
    expect(await detail("contact", contactId)).toMatchObject({ doc: fileRefId });
    expect(await fileStatusFor(stack, users.contactEditor, fileRefId)).toBe(200);

    const upload = await detail<{ version: number }>("upload", uploadId);
    const cleared = await stack.http.writeOk<{ version: number }>(
      "rebind-probe:write:upload:update",
      { id: uploadId, version: upload.version, changes: { file: null } },
      users.clerk,
    );
    await stack.http.writeOk(
      "rebind-probe:write:upload:delete",
      { id: uploadId, version: cleared.version },
      users.clerk,
    );
    expect(await boundTo(fileRefId)).toBe(contactId);
    expect(await fileStatusFor(stack, users.contactEditor, fileRefId)).toBe(200);
  });

  test("a system job cannot point the file at a record that does not exist", async () => {
    const { fileRefId, uploadId } = await uploadBoundFile(stack);

    await dispatchRebind({ fileRefId, uploadId, contactId: crypto.randomUUID() });
    await expect(stack.drainJobs()).rejects.toThrow(/rebind-as-system/);

    expect(await boundTo(fileRefId)).toBe(uploadId);
  });

  test("a system job may point the file at a soft-deleted record of its tenant, which keeps holding it", async () => {
    const { fileRefId, uploadId } = await uploadBoundFile(stack);
    const keepsakeId = await createDeletedKeepsake(stack, users.clerk);

    await dispatchRebind({ fileRefId, uploadId, contactId: keepsakeId, targetType: "keepsake" });
    await stack.drainJobs();

    expect(await ownerOf(stack, fileRefId)).toEqual({
      entityType: "keepsake",
      entityId: keepsakeId,
      fieldName: "doc",
    });
  });

  test("a system job cannot point the file at another tenant's soft-deleted record", async () => {
    const { fileRefId, uploadId } = await uploadBoundFile(stack);
    const foreignKeepsakeId = await createDeletedKeepsake(stack, users.foreignClerk);

    const payload = { fileRefId, uploadId, contactId: foreignKeepsakeId, targetType: "keepsake" };
    await dispatchRebind(payload);
    await expect(stack.drainJobs()).rejects.toThrow(/rebind-as-system/);

    expect(await boundTo(fileRefId)).toBe(uploadId);
  });

  test("another tenant's file is not found and stays where it is", async () => {
    const { fileRefId, uploadId } = await uploadBoundFile(stack);
    const foreignContactId = await createContact(stack, users.foreignClerk);

    expect(
      await rebindAs(stack, users.foreignClerk, {
        fileRefId,
        uploadId,
        contactId: foreignContactId,
      }),
    ).toBe("not-found");
    expect(await boundTo(fileRefId)).toBe(uploadId);
  });

  test("a caller who may not write the target is refused", async () => {
    const { fileRefId, uploadId, contactId } = await uploadWithContact();

    const notWritable = await stack.http.writeErr(
      REBIND,
      { fileRefId, uploadId, contactId },
      users.uploadEditor,
    );
    expect(notWritable.code).toBe("access_denied");
    expect(notWritable.message).toContain("contact.doc of");

    expect(await boundTo(fileRefId)).toBe(uploadId);
  });

  test("a caller who may not read the file gets the answer of an unknown id, whatever owner it names", async () => {
    const { fileRefId, uploadId, contactId } = await uploadWithContact();
    const unknownId = crypto.randomUUID();

    const unreadableAtSource = await rebindAs(stack, users.contactEditor, {
      fileRefId,
      uploadId,
      contactId,
    });
    const unreadableElsewhere = await rebindAs(stack, users.contactEditor, {
      fileRefId,
      uploadId: crypto.randomUUID(),
      contactId,
    });
    const unknown = await rebindAs(stack, users.contactEditor, {
      fileRefId: unknownId,
      uploadId,
      contactId,
    });

    expect([unreadableAtSource, unreadableElsewhere]).toEqual([unknown, unknown]);
    expect(unknown).toBe("not-found");
    expect(await boundTo(fileRefId)).toBe(uploadId);
  });

  test("a target field the file does not fit is refused", async () => {
    const { fileRefId, uploadId, contactId } = await uploadWithContact();

    const refused = await stack.http.writeErr(
      REBIND,
      { fileRefId, uploadId, contactId, fieldName: "photo" },
      users.clerk,
    );
    expect(refused.code).toBe("unprocessable");
    expect(await boundTo(fileRefId)).toBe(uploadId);
  });

  test("of two parallel rebinds exactly one wins and the file points at the winner", async () => {
    const { fileRefId, uploadId } = await uploadBoundFile(stack);
    const contactIds = [await createContact(stack), await createContact(stack)] as const;

    const outcomes = await Promise.all(
      contactIds.map((contactId) =>
        rebindAs(stack, users.clerk, { fileRefId, uploadId, contactId }),
      ),
    );

    expect(outcomes.filter((outcome) => outcome === "rebound")).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome !== "rebound")).toMatch(/^(moved|version-conflict)$/);
    expect(await boundTo(fileRefId)).toBe(contactIds.at(outcomes.indexOf("rebound")));
  });
});
