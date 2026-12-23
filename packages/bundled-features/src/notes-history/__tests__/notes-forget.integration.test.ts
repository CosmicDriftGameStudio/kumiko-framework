// Forgetting a person erases the text of the notes that mention the person or hang on the person
// as host, in every tenant the person ever belonged to, whatever retention protects the host.

import { beforeEach, describe, expect, test } from "bun:test";
import {
  isPiiCiphertext,
  PII_ERASED_SENTINEL,
  type SubjectId,
} from "@cosmicdrift/kumiko-framework/crypto";
import { asRawClient, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  defineFeature,
  EXT_USER_DATA,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createInMemoryFileProvider } from "@cosmicdrift/kumiko-framework/files";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import {
  colleagueOf,
  resetPiiSubjectKmsForTests,
  seedRowViaEventStore,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { drainEventConsumers } from "@cosmicdrift/kumiko-testing/stack";
import { ComplianceProfileHandlers } from "../../compliance-profiles/index.ts";
import {
  FORGET_SUBJECT_QUALIFIED_NAME,
  SUBJECT_KEY_ERASER_CONSUMER_NAME,
} from "../../crypto-shredding/constants.ts";
import { createCryptoShreddingFeature } from "../../crypto-shredding/index.ts";
import { tenantRetentionOverrideTable } from "../../data-retention/index.ts";
import { decryptStoredPii } from "../../shared/index.ts";
import { tenantMembershipsTable } from "../../tenant/index.ts";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import {
  dataRightsSuite,
  newTenantId,
} from "../../user-data-rights/__tests__/data-rights-stage.ts";
import { noteMentionTable } from "../executor.ts";
import { createNotesHistoryFeature } from "../feature.ts";
import { noteMentionExportHook } from "../user-data-hooks.ts";
import { contact, invoice, noteHosts, notesOn } from "./notes-stage.ts";

const hookTenants: TenantId[] = [];
const hookProbe = defineFeature("note-forget-hook-probe", (r) => {
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "contact",
    export: async () => null,
    delete: async (ctx) => void hookTenants.push(ctx.tenantId),
  });
});

const { stack, member, dueMember, runForget } = dataRightsSuite({
  fileStore: createInMemoryFileProvider(),
  features: [
    createNotesHistoryFeature({ parents: ["contact", "invoice"] }),
    createCryptoShreddingFeature(),
    noteHosts,
    hookProbe,
  ],
});
const { host, addNote, noteOutcome, bodyOf, storedCount, exported } = notesOn(stack);
subjectKeysForEachTest();
beforeEach(() => {
  hookTenants.length = 0;
});

const newAuthor = () => userOfNewTenant(["TenantMember"]);
const mentionsOf = ({ id: subjectId }: { readonly id: string }) =>
  selectMany(stack.db, noteMentionTable, { subjectId });

/** An author with a contact, in a tenant whose member `subject` is due for deletion. */
async function subjectInNewTenant(alsoIn: readonly TenantId[] = []) {
  const author = newAuthor();
  const subject = await dueMember({ tenants: [author.tenantId, ...alsoIn] });
  return { author, subject, mentions: [subject.id], onContact: await host(contact, author) };
}

async function forgetDue({ id }: { readonly id: string }) {
  const result = await runForget();
  expect(result).toMatchObject({ processedUserIds: [id], errors: [] });
  return result;
}

describe("the clean-up run of a member who is due", () => {
  test("erases the note with the mention and leaves the others readable", async () => {
    const { author, subject, onContact } = await subjectInNewTenant();
    const mentions = [subject.id, subject.id];
    const mentioning = await addNote(onContact, author, { body: "about S", mentions });
    const unrelated = await addNote(onContact, author, { body: "unrelated note" });
    expect(await mentionsOf(subject)).toEqual([expect.objectContaining({ noteId: mentioning })]);

    await forgetDue(subject);
    expect(await bodyOf(mentioning, author)).toBe(PII_ERASED_SENTINEL);
    expect(await bodyOf(unrelated, author)).toBe("unrelated note");
  });

  test.each(["anonymize", "blockDelete", "hardDelete"])(
    "erases the note on a host the tenant keeps with %s",
    async (strategy) => {
      const { author, subject, mentions, onContact } = await subjectInNewTenant();
      await retain(author, strategy);
      const mentioning = await addNote(onContact, author, { mentions });

      await forgetDue(subject);
      expect(await bodyOf(mentioning, author)).toBe(PII_ERASED_SENTINEL);
    },
  );

  test.each([
    ["with", ["de-hr-dsgvo-hgb"]],
    ["without", []],
  ])("erases the note on an invoice %s a profile that keeps invoices", async (_name, profiles) => {
    const { author, subject, mentions } = await subjectInNewTenant();
    for (const profileKey of profiles) {
      const admin = colleagueOf(author);
      await stack.http.writeOk(ComplianceProfileHandlers.setProfile, { profileKey }, admin);
    }
    const mentioning = await addNote(await host(invoice, author), author, { mentions });

    await forgetDue(subject);
    expect(await bodyOf(mentioning, author)).toBe(PII_ERASED_SENTINEL);
  });

  test("leaves the note readable without a mounted KMS", async () => {
    resetPiiSubjectKmsForTests();
    const { author, subject, mentions, onContact } = await subjectInNewTenant();
    const mentioning = await addNote(onContact, author, { body: "plaintext body", mentions });

    await forgetDue(subject);
    expect(await bodyOf(mentioning, author)).toBe("plaintext body");
  });

  test("reaches a tenant the member already left, and no tenant of others", async () => {
    const stillIn = newTenantId();
    const { author, subject, mentions, onContact } = await subjectInNewTenant([stillIn]);
    const leftTenant = author.tenantId;
    const mentioning = await addNote(onContact, author, { body: "about X", mentions });

    const stranger = newAuthor();
    await member({ tenants: [stranger.tenantId] });
    const unrelated = await addNote(await host(contact, stranger), stranger, { body: "not X" });

    const membership = { userId: subject.id, tenantId: leftTenant };
    const operator = { ...TestUsers.systemAdmin, tenantId: leftTenant };
    await stack.http.writeOk(TenantHandlers.removeMember, membership, operator);
    expect(await selectMany(stack.db, tenantMembershipsTable, membership)).toEqual([]);

    const { hookCallsAttempted } = await forgetDue(subject);
    expect(await bodyOf(mentioning, author)).toBe(PII_ERASED_SENTINEL);
    expect(await bodyOf(unrelated, stranger)).toBe("not X");
    // The live membership is in the history as well and still counts once.
    expect([...hookTenants].sort()).toEqual([leftTenant, stillIn].sort());
    expect(hookCallsAttempted).toBe(stack.registry.getExtensionUsages(EXT_USER_DATA).length * 2);
  });
});

describe("forget-subject", () => {
  /** Only a SystemAdmin may forget a person who is no member of the officer's tenant. */
  const forgetPerson = (userId: string) =>
    forgetSubject({ kind: "user", userId }, TestUsers.systemAdmin);
  const officerOf = (author: SessionUser) => colleagueOf(author, ["DataProtectionOfficer"]);

  /** The keys of the subject go in a consumer afterwards. */
  async function forgetSubject(subject: SubjectId, officer: SessionUser): Promise<void> {
    const reason = "authority request for contact erasure";
    await stack.http.writeOk(FORGET_SUBJECT_QUALIFIED_NAME, { subject, reason }, officer);
    await drainEventConsumers(stack, [SUBJECT_KEY_ERASER_CONSUMER_NAME]);
  }

  test("user: erases the notes on the person and those that mention the person", async () => {
    const author = newAuthor();
    const mentioned = await member({ tenants: [author.tenantId] });
    const [onSubject, onOther] = [await host(contact, author), await host(contact, author)];
    const attached = await addNote(onSubject, author, { body: "note on X" });
    const mentions = [mentioned.id];
    const mentioning = await addNote(onOther, author, { body: "about S", mentions });
    const unrelated = await addNote(onOther, author, { body: "unrelated" });

    await forgetPerson(onSubject.entityId);
    expect(await bodyOf(attached, author)).toBe(PII_ERASED_SENTINEL);
    expect(await bodyOf(mentioning, author)).toBe("about S");

    await forgetSubject({ kind: "user", userId: mentioned.id }, officerOf(author));
    expect(await bodyOf(mentioning, author)).toBe(PII_ERASED_SENTINEL);
    expect(await bodyOf(unrelated, author)).toBe("unrelated");
  });

  test("the author: the notes stay readable", async () => {
    const author = newAuthor();
    const note = await addNote(await host(contact, author), author, { body: "by the author" });
    await forgetPerson(author.id);
    expect(await bodyOf(note, author)).toBe("by the author");
  });

  test.each(["anonymize", "blockDelete"])(
    "erases the note on a host the tenant keeps with %s",
    async (strategy) => {
      const author = newAuthor();
      await retain(author, strategy);
      const onContact = await host(contact, author);
      const attached = await addNote(onContact, author);
      await forgetPerson(onContact.entityId);
      expect(await bodyOf(attached, author)).toBe(PII_ERASED_SENTINEL);
    },
  );

  test("record: erases the notes on that row only", async () => {
    const author = newAuthor();
    const [onSubject, onOther] = [await host(contact, author), await host(contact, author)];
    const attached = await addNote(onSubject, author);
    const spared = await addNote(onOther, author, { body: "kept" });

    await forgetSubject(
      { kind: "record", entity: "contact", id: onSubject.entityId },
      officerOf(author),
    );
    expect(await bodyOf(attached, author)).toBe(PII_ERASED_SENTINEL);
    expect(await bodyOf(spared, author)).toBe("kept");
  });
});

describe("mentions", () => {
  test("of someone outside the tenant are refused, and nothing is stored", async () => {
    const author = newAuthor();
    const onContact = await host(contact, author);
    const outsider = await member({ tenants: [newTenantId()] });

    const mentions = [outsider.id];
    expect(await noteOutcome(onContact, author, { mentions })).toBe("400 validation_error");
    expect(await storedCount(onContact)).toBe(0);
    expect(await mentionsOf(outsider)).toEqual([]);
  });

  test("that cannot be stored take the note back with them", async () => {
    const { author, mentions, onContact } = await subjectInNewTenant();
    const raw = asRawClient(stack.db);
    await raw.unsafe(`
      CREATE FUNCTION note_test_reject() RETURNS trigger AS $$
      BEGIN RAISE EXCEPTION 'mention insert rejected'; END $$ LANGUAGE plpgsql
    `);
    await raw.unsafe(`
      CREATE TRIGGER note_test_reject BEFORE INSERT ON read_note_mentions
      FOR EACH ROW EXECUTE FUNCTION note_test_reject()
    `);
    try {
      expect(await noteOutcome(onContact, author, { mentions })).toBe("500 internal_error");
      expect(await storedCount(onContact)).toBe(0);
    } finally {
      await raw.unsafe("DROP FUNCTION note_test_reject() CASCADE");
    }
    await addNote(onContact, author, { mentions });
    expect(await storedCount(onContact)).toBe(1);
  });

  test("put the note into the export of the person, encrypted as stored", async () => {
    const author = newAuthor();
    const mentioned = await member({ tenants: [author.tenantId] });
    const onContact = await host(contact, author);
    const mentions = [mentioned.id];
    const noteId = await addNote(onContact, author, { body: "about S", mentions });
    await addNote(onContact, author, { body: "unrelated note" });

    const snippet = await exported(noteMentionExportHook, mentioned);
    expect(snippet).toEqual({
      entity: "note-mention",
      rows: [expect.objectContaining({ ...onContact, noteId })],
    });
    // The export pipeline decrypts such values in one place.
    const body = String(snippet?.rows[0]?.["body"]);
    expect(isPiiCiphertext(body)).toBe(true);
    expect(await decryptStoredPii(body, "body", "notes-history-test")).toBe("about S");
    expect(await exported(noteMentionExportHook, colleagueOf(author))).toBeNull();
  });

  test("are not needed for the export of the notes on the person", async () => {
    const author = newAuthor();
    const onContact = await host(contact, author);
    const attached = await addNote(onContact, author);
    await addNote(await host(contact, author), author);

    const snippet = await exported(noteMentionExportHook, { ...author, id: onContact.entityId });
    expect(snippet?.rows.map((row) => row["noteId"])).toEqual([attached]);
  });
});

function retain({ tenantId }: SessionUser, strategy: string) {
  return seedRowViaEventStore(stack.db, tenantRetentionOverrideTable, {
    entityName: "contact",
    config: JSON.stringify({ keepFor: "1y", strategy }),
    reason: "test",
    tenantId,
  });
}
