// Personal fields that are not plain text, over HTTP. A personal jsonb field is ciphertext (a JSON
// string) in the read row and the event; a personal file field keeps its plain id array, because
// file fields are excluded from PII encryption.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  colleagueOf,
  resetPiiSubjectKmsForTests,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { buildEntityTable } from "../../db/index.ts";
import { selectMany } from "../../db/query.ts";
import {
  createEntity,
  createImagesField,
  createJsonbField,
  defineFeature,
  type SessionUser,
} from "../../engine/index.ts";
import { fileOf, filesStage, jpegBytes, requiredText } from "../../files/__tests__/files-stage.ts";
import { rebuildProjection } from "../../pipeline/index.ts";
import { InMemoryKmsAdapter } from "../in-memory-kms-adapter.ts";
import {
  configurePiiSubjectKms,
  PII_CIPHERTEXT_PREFIX_JSON,
  PII_ERASED_SENTINEL,
} from "../pii-field-encryption.ts";

const albumEntity = createEntity({
  name: "album",
  table: "personal_fields_albums",
  fields: {
    title: requiredText,
    answers: createJsonbField({ personal: "tenant" }),
    photos: createImagesField({ personal: "tenant" }),
  },
});
const albumTable = buildEntityTable(albumEntity);

const files = filesStage({
  features: [
    defineFeature("personalfields", (r) => {
      r.entity(albumEntity);
      r.crud(albumEntity, {
        write: { access: { roles: ["Admin"] } },
        read: { access: { roles: ["Admin", "Reader"] } },
      });
    }),
  ],
});
const { stack } = files;
const albums = files.records("personalfields", "album");

let kms: InMemoryKmsAdapter;
beforeEach(() => {
  kms = new InMemoryKmsAdapter();
  configurePiiSubjectKms(kms);
});
afterEach(() => resetPiiSubjectKmsForTests());

const rebuild = () =>
  rebuildProjection("personalfields:projection:album-entity", {
    db: stack.db,
    registry: stack.registry,
  });

/** An album of a new tenant with only `field` set. */
async function albumWith(field: "answers" | "photos", value: unknown, admin: SessionUser) {
  const id = await albums.create(admin, { title: "Album", [field]: value });
  return {
    id,
    async change(next: unknown): Promise<void> {
      const { version } = await albums.detail(admin, id);
      await albums.update(admin, id, { [field]: next }, Number(version));
    },
    async column(): Promise<unknown> {
      return (await selectMany<Record<string, unknown>>(stack.db, albumTable, { id }))[0]?.[field];
    },
    async createdEvent(): Promise<unknown> {
      return (await storedEvents(stack.db, { aggregateId: id }))[0]?.payload[field];
    },
    /** What detail and list answer; both read the same column. */
    async shown(): Promise<unknown> {
      const shown = (await albums.detail(admin, id))[field];
      const { rows } = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
        "personalfields:query:album:list",
        { limit: 10 },
        admin,
      );
      expect(rows.map((row) => row[field])).toEqual([shown]);
      return shown;
    },
  };
}

describe("personal jsonb field", () => {
  const ANSWERS = { question: "what is 2+2?", nested: { answers: [4, "four"], ok: true } };
  const ciphertextOf = ({ tenantId }: SessionUser) =>
    expect.stringMatching(new RegExp(`^${PII_CIPHERTEXT_PREFIX_JSON}tenant:${tenantId}:`));

  test("row and event hold ciphertext; detail and list return the object, also after a rebuild", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const album = await albumWith("answers", ANSWERS, admin);

    const column = await album.column();
    expect(column).toEqual(ciphertextOf(admin));
    expect(column).not.toContain("what is 2+2");
    expect(await album.createdEvent()).toEqual(ciphertextOf(admin));
    expect(await album.shown()).toEqual(ANSWERS);

    await rebuild();
    expect(await album.column()).toEqual(ciphertextOf(admin));
    expect(await album.shown()).toEqual(ANSWERS);
  });

  test("update re-encrypts the new object", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const album = await albumWith("answers", ANSWERS, admin);
    await album.change({ replaced: [1, 2, 3] });
    expect(await album.column()).toEqual(ciphertextOf(admin));
    expect(await album.shown()).toEqual({ replaced: [1, 2, 3] });
  });

  test("erased tenant key: list and detail return the sentinel without an error", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const album = await albumWith("answers", ANSWERS, admin);
    await kms.eraseKey({ kind: "tenant", tenantId: admin.tenantId });
    expect(await album.shown()).toBe(PII_ERASED_SENTINEL);

    await rebuild();
    expect(await album.shown()).toBe(PII_ERASED_SENTINEL);
  });

  test("legacy plaintext row and event (written before the KMS was on) stay readable and rebuildable", async () => {
    const admin = userOfNewTenant(["Admin"]);
    resetPiiSubjectKmsForTests();
    const album = await albumWith("answers", ANSWERS, admin);
    expect(await album.column()).toEqual(ANSWERS);
    expect(await album.createdEvent()).toEqual(ANSWERS);

    configurePiiSubjectKms(kms);
    expect(await album.shown()).toEqual(ANSWERS);

    await rebuild();
    expect(await album.column()).toEqual(ANSWERS);
    expect(await album.shown()).toEqual(ANSWERS);

    await album.change({ migrated: true });
    expect(await album.column()).toEqual(ciphertextOf(admin));
    expect(await album.shown()).toEqual({ migrated: true });
  });
});

describe("personal plural file field", () => {
  const upload = (admin: SessionUser) =>
    files.upload(admin, fileOf("photo.jpg", "image/jpeg", jpegBytes), {
      entityType: "album",
      fieldName: "photos",
    });

  test("column, detail and list hold the plain ordered array, also after a reorder and a rebuild", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const [first, second, third] = [await upload(admin), await upload(admin), await upload(admin)];
    const album = await albumWith("photos", [second, first], admin);
    expect(await album.column()).toEqual([second, first]);
    expect(await album.shown()).toEqual([second, first]);

    await album.change([third, second]);
    expect(await album.shown()).toEqual([third, second]);

    await rebuild();
    expect(await album.column()).toEqual([third, second]);
    expect(await album.shown()).toEqual([third, second]);
  });

  test("a pending upload bound by the create is readable by a second reader until an update removes it", async () => {
    const admin = userOfNewTenant(["Admin"]);
    const reader = colleagueOf(admin, ["Reader"]);
    const photo = await upload(admin);
    expect(await files.statuses(photo, reader)).toEqual([404]);

    const album = await albumWith("photos", [photo], admin);
    expect(await files.statuses(photo, reader)).toEqual([200]);

    await album.change([]);
    expect(await files.statuses(photo, reader)).toEqual([404]);
  });
});
