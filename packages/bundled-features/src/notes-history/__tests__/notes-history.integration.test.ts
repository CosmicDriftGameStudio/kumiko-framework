import { describe, expect, test } from "bun:test";
import { isPiiCiphertext } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  colleagueOf,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { storedAccount } from "../../__tests__/account-stage.ts";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { userTable } from "../../user/index.ts";
import { noteEntryDeleteHook, noteEntryExportHook } from "../user-data-hooks.ts";
import { NotesHistoryHandlers } from "../web/constants.ts";
import { contact, notesSuite } from "./notes-stage.ts";

const tokenSessions = new Map<string, SessionUser>();
const { stack, host, addNote, noteOutcome, list, bodyOf, storedCount, exported } = notesSuite(
  { parents: ["contact"] },
  {
    features: identityFeatures(),
    authConfig: {
      membershipQuery: "notes-history:query:nonexistent",
      tokenVerifier: async (token) => tokenSessions.get(token) ?? null,
    },
  },
);

const newMember = () => userOfNewTenant(["TenantMember"]);

describe("add and list", () => {
  test("a note keeps its author and time, and no name if the author has no account", async () => {
    const author = newMember();
    const onContact = await host(contact, author);
    const id = await addNote(onContact, author, { body: "Called about renewal" });

    expect(await list(colleagueOf(author), onContact)).toEqual([
      expect.objectContaining({
        ...onContact,
        id,
        body: "Called about renewal",
        authorId: author.id,
        authorName: null,
        insertedAt: expect.any(String),
      }),
    ]);
  });

  test("an author in the payload is ignored", async () => {
    const author = newMember();
    const onContact = await host(contact, author);
    const claimed = { authorId: colleagueOf(author).id, authorName: "Fake Display Name" };
    await addNote(onContact, author, claimed);

    expect(await list(author, onContact)).toEqual([
      expect.objectContaining({ authorId: author.id, authorName: null }),
    ]);
  });

  test("notes accumulate on their host, and the filter leaves out those of other hosts", async () => {
    const author = newMember();
    const [first, second] = [await host(contact, author), await host(contact, author)];
    for (const body of ["first", "second", "third"]) await addNote(first, author, { body });
    await addNote(second, author, { body: "elsewhere" });

    const bodiesOn = async (onHost: typeof first) =>
      (await list(author, onHost)).map(({ body }) => body).sort();
    expect(await bodiesOn(first)).toEqual(["first", "second", "third"]);
    expect(await bodiesOn(second)).toEqual(["elsewhere"]);
  });

  test("a blank body is refused", async () => {
    const author = newMember();
    const onContact = await host(contact, author);
    expect(await noteOutcome(onContact, author, { body: "  " })).toBe("400 validation_error");
    expect(await storedCount(onContact)).toBe(0);
  });

  test("another tenant sees none of the notes", async () => {
    const author = userOfNewTenant();
    const onContact = await host(contact, author);
    await addNote(onContact, author);

    expect(await list(userOfNewTenant(), onContact)).toEqual([]);
    expect(await list(author, onContact)).toHaveLength(1);
  });
});

describe("the name of the author", () => {
  subjectKeysForEachTest();
  const writer = (displayName: string) =>
    storedAccount(stack, { displayName, roles: ["TenantMember"] });

  test("is the decrypted display name of the account", async () => {
    const author = await writer("Priya Natarajan");
    // Without a ciphertext at rest the test would pass without any decryption.
    const [account] = await selectMany<{ displayName: string }>(stack.db, userTable, {
      id: author.id,
    });
    expect(isPiiCiphertext(account?.displayName)).toBe(true);
    const onContact = await host(contact, author);
    const id = await addNote(onContact, author);

    expect(await list(author, onContact)).toEqual([
      expect.objectContaining({ id, authorName: "Priya Natarajan" }),
    ]);
  });

  test("is stored for a token session too", async () => {
    const author = await writer("Token Author");
    const onContact = await host(contact, author);
    const tokenId = crypto.randomUUID();
    const pat = { tokenId, scopes: [], allowedQns: [NotesHistoryHandlers.addNote] };
    tokenSessions.set("kpat_notes-author", { ...author, pat });

    const response = await stack.app.request("/api/write", {
      method: "POST",
      headers: { Authorization: "Bearer kpat_notes-author", "Content-Type": "application/json" },
      body: JSON.stringify({
        type: NotesHistoryHandlers.addNote,
        payload: { ...onContact, body: "Via token." },
      }),
    });
    expect(response.status).toBe(200);
    expect(await list(author, onContact)).toEqual([
      expect.objectContaining({ authorId: author.id, authorName: "Token Author" }),
    ]);
  });

  test("stays empty for a writer whose id is no uuid", async () => {
    const service = { ...newMember(), id: "service-writer" };
    const onContact = await host(contact, service);
    await addNote(onContact, service, { body: "From a service." });

    expect(await list(service, onContact)).toEqual([
      expect.objectContaining({
        body: "From a service.",
        authorId: "service-writer",
        authorName: null,
      }),
    ]);
  });
});

describe("user data hooks of the author", () => {
  test("the export has only the author's own notes, and is null without any", async () => {
    const author = newMember();
    const onContact = await host(contact, author);
    await addNote(onContact, author, { body: "by author" });
    await addNote(onContact, colleagueOf(author, ["TenantMember"]), { body: "by other" });

    expect(await exported(noteEntryExportHook, author)).toEqual({
      entity: "note-entry",
      rows: [{ ...onContact, body: "by author", authorName: null, insertedAt: expect.anything() }],
    });
    expect(await exported(noteEntryExportHook, colleagueOf(author))).toBeNull();
  });

  test("the delete hook leaves the author's notes alone", async () => {
    const author = newMember();
    const { tenantId } = author;
    const id = await addNote(await host(contact, author), author, { body: "kept" });

    const db = createTenantDb({ db: stack.db, tenantId, mode: "tenant" });
    const context = { db, registry: stack.registry, tenantId, userId: author.id };
    expect(await noteEntryDeleteHook(context, "delete")).toBeUndefined();
    expect(await bodyOf(id, author)).toBe("kept");
  });
});
