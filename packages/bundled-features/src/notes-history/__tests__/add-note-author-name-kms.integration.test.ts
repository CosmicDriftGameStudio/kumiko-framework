// add-note's authorName stamping (see add-note.write.ts): the handler reads
// the caller's own read_users row (ctx.db.raw, tenant-agnostic self-lookup —
// same pattern as user-data-rights/handlers/cancel-deletion.write.ts) and
// decrypts displayName before writing it as authorName. Pinned with a real
// KMS adapter so the round-trip is proven end-to-end, not assumed from a
// no-op-encrypt test env — a later refactor that silently reintroduces the
// raw UUID or gets stuck on the placeholder would fail this.
//
// add-note's parent-visibility check is unconditional, so a minimal `contact`
// fixture entity (PASS_CLAUSE) is mounted below and seeded with the one row
// this file writes a note to — orthogonal to what this file actually tests
// (authorName stamping).

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { TokenVerifier } from "@cosmicdrift/kumiko-framework/api";
import {
  configurePiiSubjectKms,
  InMemoryKmsAdapter,
  isPiiCiphertext,
} from "@cosmicdrift/kumiko-framework/crypto";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  resetPiiSubjectKmsForTests,
  seedRowViaEventStore,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
} from "@cosmicdrift/kumiko-testing/stack";
import { createUserFeature } from "../../user/index.ts";
import { userEntity, userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { noteEntryEntity, noteMentionEntity } from "../entity.ts";
import { createNotesHistoryFeature } from "../feature.ts";
import { NotesHistoryHandlers, NotesHistoryQueries } from "../web/constants.ts";

const notesHistoryFeature = createNotesHistoryFeature({ parents: ["contact"] });
const tenantId = testTenantId(1);

const CONTACT_TABLE = "notes_kms_test_contacts";
const contactEntity = createEntity({
  name: "contact",
  table: CONTACT_TABLE,
  fields: {
    name: createTextField({
      required: true,
      maxLength: 64,
      personal: false,
      reason: "technical_reference",
    }),
  },
});
const contactFixtureFeature = defineFeature("notes-kms-test-contact-fixture", (r) => {
  r.entity(contactEntity);
});
const CONTACT_KMS_AUTHOR = "40000000-0000-4000-8000-000000000001";

let stack: TestStack;
const tokenUsers = new Map<string, SessionUser>();
const verifyToken: TokenVerifier = async (raw) => tokenUsers.get(raw) ?? null;

function memberUser(userId: string): SessionUser {
  return { id: userId, tenantId, roles: ["TenantMember"] };
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [createUserFeature(), notesHistoryFeature, contactFixtureFeature],
    authConfig: { membershipQuery: "notes-history:query:nonexistent", tokenVerifier: verifyToken },
  });
  await unsafeCreateEntityTable(stack.db, noteEntryEntity);
  await unsafeCreateEntityTable(stack.db, noteMentionEntity);
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, contactEntity);
  await seedRowViaEventStore(stack.db, buildEntityTable(contactEntity), {
    id: CONTACT_KMS_AUTHOR,
    tenantId,
    name: CONTACT_KMS_AUTHOR,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(() => {
  resetPiiSubjectKmsForTests();
});

describe("add-note — authorName stamped from the writer's own user row", () => {
  test("with an active KMS, the written note carries the writer's decrypted displayName — not the UUID, not the placeholder", async () => {
    // KMS active BEFORE the seed — seedUser runs through the executor, so
    // the row reflects the encrypted prod state.
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    const { id: userId } = await seedUser(stack.db, {
      email: "notes-author@example.com",
      displayName: "Priya Natarajan",
      emailVerified: true,
    });

    // Prove the row is actually ciphertext at rest — otherwise a no-op
    // encrypt path would make this test pass while proving nothing.
    const rawUserRows = await selectMany<{ displayName: unknown }>(stack.db, userTable, {
      id: userId,
    });
    expect(isPiiCiphertext(rawUserRows[0]?.displayName)).toBe(true);

    const { id: noteId } = await stack.http.writeOk<{ id: string }>(
      NotesHistoryHandlers.addNote,
      { entityType: "contact", entityId: CONTACT_KMS_AUTHOR, body: "Called back." },
      memberUser(userId),
    );

    const { rows } = await stack.http.queryOk<{ rows: Array<Record<string, unknown>> }>(
      NotesHistoryQueries.noteList,
      { filter: { field: "entityId", op: "eq", value: CONTACT_KMS_AUTHOR } },
      memberUser(userId),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.["id"]).toBe(noteId);
    expect(rows[0]?.["authorName"]).toBe("Priya Natarajan");
    expect(rows[0]?.["authorName"]).not.toBe(userId);
    expect(rows[0]?.["authorName"]).not.toBe("Unknown author");
  });

  test("a token session writes the note with the author's displayName too", async () => {
    configurePiiSubjectKms(new InMemoryKmsAdapter());
    const { id: userId } = await seedUser(stack.db, {
      email: "notes-token-author@example.com",
      displayName: "Token Author",
      emailVerified: true,
    });
    tokenUsers.set("kpat_notes-author", {
      ...memberUser(userId),
      pat: {
        tokenId: "00000000-0000-4000-8000-0000000000e1",
        scopes: [],
        allowedQns: [NotesHistoryHandlers.addNote],
      },
    });

    const res = await stack.app.request("/api/write", {
      method: "POST",
      headers: { Authorization: "Bearer kpat_notes-author", "Content-Type": "application/json" },
      body: JSON.stringify({
        type: NotesHistoryHandlers.addNote,
        payload: { entityType: "contact", entityId: CONTACT_KMS_AUTHOR, body: "Via token." },
      }),
    });
    expect(res.status).toBe(200);

    const { rows } = await stack.http.queryOk<{ rows: Array<Record<string, unknown>> }>(
      NotesHistoryQueries.noteList,
      { filter: { field: "authorId", op: "eq", value: userId } },
      memberUser(userId),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["authorName"]).toBe("Token Author");
  });

  test("a writer whose id is no uuid still gets the note saved, without a name", async () => {
    const writer = memberUser("service-writer");
    await stack.http.writeOk(
      NotesHistoryHandlers.addNote,
      { entityType: "contact", entityId: CONTACT_KMS_AUTHOR, body: "From a service." },
      writer,
    );

    const { rows } = await stack.http.queryOk<{ rows: Array<Record<string, unknown>> }>(
      NotesHistoryQueries.noteList,
      { filter: { field: "authorId", op: "eq", value: writer.id } },
      writer,
    );
    expect(rows.map((row) => [row["body"], row["authorName"]])).toEqual([
      ["From a service.", null],
    ]);
  });
});
