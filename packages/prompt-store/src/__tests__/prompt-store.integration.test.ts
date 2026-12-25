// prompt-store full-stack integration: edit via real HTTP write → resolve
// via the active-version resolver (real Postgres + Redis, real dispatcher).

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { configValuesTable } from "@cosmicdrift/kumiko-bundled-features/config";
import { tenantSecretsTable } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { tenantMembershipsTable, tenantTable } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { seedTenantMembership } from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { userTable } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import {
  buildEntityTable,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import { clearTables, createTenantDb } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { promptRevisionAggregateId } from "../feature.ts";
import { promptStoreFeature, promptTemplateVersionEntity, resolveActivePrompt } from "../index.ts";

const features = composeFeatures(
  [aiFoundationFeature, promptStoreFeature] as unknown as Parameters<typeof composeFeatures>[0],
  { includeBundled: true },
);

let stack: TestStack;
// Seeded in beforeAll (needs stack.db) rather than a module-level
// createTestUser() — the "keys resolves an author name" test needs
// tenantAdmin to be a real tenant-member row, not just an in-memory
// SessionUser, so tenant:query:members has something to find.
let tenantAdmin: SessionUser;
const versionTable = buildEntityTable(promptTemplateVersionEntity);

// Display name the seeded tenantAdmin resolves to via resolveAuthorLabels'
// tenant:query:members batch lookup.
const TENANT_ADMIN_DISPLAY_NAME = "Prompt Admin";

beforeAll(async () => {
  // With a subject-KMS configured, a PII-annotated column comes back as
  // ciphertext through resolveActivePrompt, which reads the projection
  // directly and has no decrypt step, so this
  // stack runs with a KMS to cover that path.
  configurePiiSubjectKms(new InMemoryKmsAdapter());
  stack = await setupAppTestStack(features, { includeBundled: false });
  await unsafePushTables(stack.db, {
    config_values: configValuesTable,
    users: userTable,
    tenants: tenantTable,
    tenant_memberships: tenantMembershipsTable,
    tenant_secrets: tenantSecretsTable,
    ai_prompt_template_versions: versionTable,
  });

  const { id: adminUserId } = await seedUser(stack.db, {
    email: "prompt-admin@example.com",
    displayName: TENANT_ADMIN_DISPLAY_NAME,
    emailVerified: true,
  });
  tenantAdmin = createTestUser({ id: adminUserId, roles: ["TenantAdmin"] });
  await seedTenantMembership(stack.db, {
    userId: adminUserId,
    tenantId: tenantAdmin.tenantId,
    roles: ["TenantAdmin"],
  });
});

afterAll(async () => {
  configurePiiSubjectKms(undefined);
  await stack?.cleanup();
});

beforeEach(async () => {
  await clearTables(stack.db, [versionTable]);
});

describe("prompt-store — edit → resolve", () => {
  test("edit appends v1; resolveActivePrompt returns it over the fallback", async () => {
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "ai-triage:system", content: "TUNED PROMPT" },
      tenantAdmin,
    );
    const active = await resolveActivePrompt(
      {
        db: createTenantDb({
          db: stack.db,
          tenantId: tenantAdmin.tenantId,
          mode: "system",
          reason: "test reads the prompt store the way the resolver does outside a dispatch",
        }),
        registry: stack.registry,
      },
      tenantAdmin.tenantId,
      "ai-triage:system",
      { fallback: "CODE DEFAULT" },
    );
    expect(active).toBe("TUNED PROMPT");
  });

  test("resolveActivePrompt returns the fallback when the store has no version", async () => {
    const active = await resolveActivePrompt(
      {
        db: createTenantDb({
          db: stack.db,
          tenantId: tenantAdmin.tenantId,
          mode: "system",
          reason: "test reads the prompt store the way the resolver does outside a dispatch",
        }),
        registry: stack.registry,
      },
      tenantAdmin.tenantId,
      "ai-summary:system",
      { fallback: "CODE DEFAULT" },
    );
    expect(active).toBe("CODE DEFAULT");
  });
});

// Each test uses a DISTINCT promptKey: beforeEach clears the projection but
// the event store persists, so reusing a (key, version) would hit the same
// deterministic aggregate stream → version_conflict.
describe("prompt-store — versioning + rollback", () => {
  test("edit twice → v1,v2; revert(1) → v3 copying v1; active == v1 content", async () => {
    const key = "tpl-lifecycle";
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "VERSION ONE" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "VERSION TWO" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:revert",
      { promptKey: key, toRevision: 1 },
      tenantAdmin,
    );

    const rows = await selectMany<{
      readonly revision: number;
      readonly content: string;
      readonly note: string | null;
    }>(
      stack.db,
      versionTable,
      { promptKey: key },
      { orderBy: { col: "revision", direction: "asc" } },
    );
    expect(rows.map((r) => r.revision)).toEqual([1, 2, 3]);
    expect(rows[2]?.content).toBe("VERSION ONE");
    expect(rows[2]?.note).toBe("revert of revision 1");

    const active = await resolveActivePrompt(
      {
        db: createTenantDb({
          db: stack.db,
          tenantId: tenantAdmin.tenantId,
          mode: "system",
          reason: "test reads the prompt store the way the resolver does outside a dispatch",
        }),
        registry: stack.registry,
      },
      tenantAdmin.tenantId,
      key,
      { fallback: "CODE DEFAULT" },
    );
    expect(active).toBe("VERSION ONE");
  });

  test("revert to a non-existent version → 422 unprocessable (not 500)", async () => {
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "k", content: "v1" },
      tenantAdmin,
    );
    const err = await stack.http.writeErr(
      "prompt-store:write:revert",
      { promptKey: "k", toRevision: 99 },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({
      reason: "prompt_store.revision_not_found",
      promptKey: "k",
      toRevision: 99,
    });
  });
});

describe("prompt-store — edit and revert guards", () => {
  const countRevisions = async (key: string) =>
    (await selectMany<{ readonly revision: number }>(stack.db, versionTable, { promptKey: key }))
      .length;

  test("an identical second edit is rejected as no change and appends nothing", async () => {
    const key = "guard:no-change";
    const payload = { promptKey: key, content: "SAME" };
    await stack.http.writeOk("prompt-store:write:edit", payload, tenantAdmin);
    const err = await stack.http.writeErr("prompt-store:write:edit", payload, tenantAdmin);
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({ reason: "prompt_store.no_change", promptKey: key });
    expect(await countRevisions(key)).toBe(1);
  });

  test("an identical edit with a note is still saved", async () => {
    const key = "guard:note-only";
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "SAME" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "SAME", note: "why" },
      tenantAdmin,
    );
    expect(await countRevisions(key)).toBe(2);
  });

  test("an edit that carries the form's null note is saved without a note", async () => {
    const key = "guard:null-note";
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "V1", note: null },
      tenantAdmin,
    );
    const rows = await selectMany<{ readonly note: string | null }>(stack.db, versionTable, {
      promptKey: key,
    });
    expect(rows.map((row) => row.note)).toEqual([null]);
  });

  test("reverting to the active revision is rejected and appends nothing", async () => {
    const key = "guard:already-active";
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "V1" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "V2" },
      tenantAdmin,
    );
    const err = await stack.http.writeErr(
      "prompt-store:write:revert",
      { promptKey: key, toRevision: 2 },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(422);
    expect(err.details).toMatchObject({
      reason: "prompt_store.already_active",
      promptKey: key,
      toRevision: 2,
    });
    expect(await countRevisions(key)).toBe(2);
  });
});

describe("prompt-store — promptKey must be URL-safe on write", () => {
  test.each([
    "a/b",
    "a?b",
    "a#b",
    "a b",
    "käse",
    ".",
    "..",
    "a%zz",
    "a%2Fb",
    "a%2fb",
    "a%3Fb",
    "a%23b",
    "a%",
    "%2E",
    "%2e%2e",
    ".%2E",
    "%2E.",
  ])("edit rejects %p with a validation error", async (promptKey) => {
    const err = await stack.http.writeErr(
      "prompt-store:write:edit",
      { promptKey, content: "x" },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(400);
  });

  test("revert rejects a key with a slash", async () => {
    const err = await stack.http.writeErr(
      "prompt-store:write:revert",
      { promptKey: "a/b", toRevision: 1 },
      tenantAdmin,
    );
    expect(err.httpStatus).toBe(400);
  });

  test("a key stored before the stricter check stays editable and revertable", async () => {
    const promptKey = "legacy%zz";
    // Seeded through the event-store executor: the handlers reject such a key now.
    const seeded = await createEventStoreExecutor(versionTable, promptTemplateVersionEntity, {
      entityName: "prompt-template-version",
    }).create(
      {
        id: promptRevisionAggregateId(tenantAdmin.tenantId, promptKey, 1),
        promptKey,
        revision: 1,
        content: "OLD",
        authorId: tenantAdmin.id,
      },
      tenantAdmin,
      createTenantDb({
        db: stack.db,
        tenantId: tenantAdmin.tenantId,
        mode: "system",
        reason: "test reads the prompt store the way the resolver does outside a dispatch",
      }),
    );
    if (!seeded.isSuccess) throw new Error("legacy prompt revision was not created");
    await stack.http.writeOk("prompt-store:write:edit", { promptKey, content: "NEW" }, tenantAdmin);
    await stack.http.writeOk(
      "prompt-store:write:revert",
      { promptKey, toRevision: 1 },
      tenantAdmin,
    );
  });

  test.each([
    "demo-app:whatsapp:uk:en",
    `demo-app:${encodeURIComponent("social marketplace")}:es:es`,
  ])("edit accepts %p", async (promptKey) => {
    await stack.http.writeOk("prompt-store:write:edit", { promptKey, content: "x" }, tenantAdmin);
  });
});

describe("prompt-store — access gates", () => {
  test("plain User is denied on edit AND revert", async () => {
    const plainUser = createTestUser({ id: 77, roles: ["User"] });
    const editErr = await stack.http.writeErr(
      "prompt-store:write:edit",
      { promptKey: "gate:probe", content: "nope" },
      plainUser,
    );
    expect(editErr.httpStatus).toBe(403);

    const revertErr = await stack.http.writeErr(
      "prompt-store:write:revert",
      { promptKey: "gate:probe", toRevision: 1 },
      plainUser,
    );
    expect(revertErr.httpStatus).toBe(403);
  });
});

describe("prompt-store — admin keys + revisions queries", () => {
  test("keys returns distinct promptKeys with active revision provenance", async () => {
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "admin:a", content: "A1", note: "first a" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "admin:a", content: "A2", note: "second a" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "admin:b", content: "B1" },
      tenantAdmin,
    );

    const data = await stack.http.queryOk<{
      readonly rows: readonly {
        readonly promptKey: string;
        readonly revision: number;
        readonly note: string | null;
        readonly authorLabel: string | null;
      }[];
      readonly nextCursor: string | null;
    }>("prompt-store:query:keys", {}, tenantAdmin);

    const byKey = Object.fromEntries(data.rows.map((i) => [i.promptKey, i]));
    expect(byKey["admin:a"]?.revision).toBe(2);
    expect(byKey["admin:a"]?.note).toBe("second a");
    // Resolved server-side via resolveAuthorLabels — never the raw user id.
    expect(byKey["admin:a"]?.authorLabel).toBe(TENANT_ADMIN_DISPLAY_NAME);
    expect(byKey["admin:b"]?.revision).toBe(1);
    // No content field on the keys payload — list stays light.
    expect(data.rows.every((i) => !("content" in i))).toBe(true);
    expect(data.nextCursor).toBeNull();
  });

  test("keys resolves a removed author's revision to null, never their raw id", async () => {
    // TenantAdmin role passes the write's access check without a users/
    // tenant_memberships row — same shape as a member who has since been
    // removed from the tenant while their revisions stay in the history.
    const removedAuthor = createTestUser({
      id: "22222222-0000-4000-8000-000000000099",
      tenantId: tenantAdmin.tenantId,
      roles: ["TenantAdmin"],
    });
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "admin:orphaned", content: "written by a since-removed admin" },
      removedAuthor,
    );

    const data = await stack.http.queryOk<{
      readonly rows: readonly { readonly promptKey: string; readonly authorLabel: string | null }[];
    }>("prompt-store:query:keys", {}, tenantAdmin);

    const byKey = Object.fromEntries(data.rows.map((i) => [i.promptKey, i]));
    expect(byKey["admin:orphaned"]?.authorLabel).toBeNull();
  });

  test("keys returns one row per key with its newest revision", async () => {
    const heavyKey = "admin:heavy";
    for (let i = 1; i <= 5; i++) {
      await stack.http.writeOk(
        "prompt-store:write:edit",
        { promptKey: heavyKey, content: `heavy-v${i}` },
        tenantAdmin,
      );
    }
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "admin:light", content: "only version" },
      tenantAdmin,
    );

    const data = await stack.http.queryOk<{
      readonly rows: readonly { readonly promptKey: string; readonly revision: number }[];
    }>("prompt-store:query:keys", {}, tenantAdmin);

    const byKey = Object.fromEntries(data.rows.map((i) => [i.promptKey, i]));
    expect(byKey["admin:heavy"]?.revision).toBe(5);
    expect(byKey["admin:light"]?.revision).toBe(1);
  });

  test("keys pages through more than 500 keys instead of cutting the list", async () => {
    const KEY_COUNT = 505;
    const SEED_BATCH = 25;
    for (let start = 0; start < KEY_COUNT; start += SEED_BATCH) {
      await Promise.all(
        Array.from({ length: Math.min(SEED_BATCH, KEY_COUNT - start) }, (_, offset) =>
          stack.http.writeOk(
            "prompt-store:write:edit",
            { promptKey: `paged:${String(start + offset).padStart(4, "0")}`, content: "x" },
            tenantAdmin,
          ),
        ),
      );
    }
    type Page = {
      readonly rows: readonly { readonly promptKey: string }[];
      readonly total?: number;
    };
    const first = await stack.http.queryOk<Page>(
      "prompt-store:query:keys",
      { limit: 500, totalCount: true },
      tenantAdmin,
    );
    const second = await stack.http.queryOk<Page>(
      "prompt-store:query:keys",
      { limit: 500, offset: 500 },
      tenantAdmin,
    );
    const pagedKeys = [...first.rows, ...second.rows]
      .map((row) => row.promptKey)
      .filter((key) => key.startsWith("paged:"));
    expect(first.rows).toHaveLength(500);
    expect(first.total).toBeGreaterThanOrEqual(KEY_COUNT);
    expect(new Set(pagedKeys).size).toBe(KEY_COUNT);
  });

  test("keys pages a sorted list with offset and limit and reports the full total", async () => {
    for (const promptKey of ["order:c", "order:a", "order:b"]) {
      await stack.http.writeOk("prompt-store:write:edit", { promptKey, content: "x" }, tenantAdmin);
    }
    type Page = {
      readonly rows: readonly { readonly promptKey: string }[];
      readonly total?: number;
    };
    const all = await stack.http.queryOk<Page>(
      "prompt-store:query:keys",
      { totalCount: true },
      tenantAdmin,
    );
    const allKeys = all.rows.map((row) => row.promptKey);
    expect(allKeys).toEqual([...allKeys].sort());
    expect(all.total).toBe(allKeys.length);

    const slice = await stack.http.queryOk<Page>(
      "prompt-store:query:keys",
      { limit: 2, offset: 1, totalCount: true },
      tenantAdmin,
    );
    expect(slice.rows.map((row) => row.promptKey)).toEqual(allKeys.slice(1, 3));
    expect(slice.total).toBe(allKeys.length);
  });

  test("keys never returns another tenant's prompt keys", async () => {
    const otherTenantAdmin = createTestUser({
      id: 2,
      tenantId: testTenantId(2),
      roles: ["TenantAdmin"],
    });
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "admin:mine", content: "own tenant" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: "admin:theirs", content: "other tenant" },
      otherTenantAdmin,
    );

    const data = await stack.http.queryOk<{
      readonly rows: readonly { readonly promptKey: string }[];
    }>("prompt-store:query:keys", {}, tenantAdmin);

    expect(data.rows.map((i) => i.promptKey)).toContain("admin:mine");
    expect(data.rows.map((i) => i.promptKey)).not.toContain("admin:theirs");
  });

  test("revisions returns newest-first history for one key", async () => {
    const key = "admin:revisions";
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "R1" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "R2", note: "tune" },
      tenantAdmin,
    );

    const data = await stack.http.queryOk<{
      readonly rows: readonly {
        readonly revision: number;
        readonly note: string | null;
        readonly authorLabel: string | null;
        readonly isActive: boolean;
      }[];
      readonly nextCursor: string | null;
    }>("prompt-store:query:revisions", { promptKey: key }, tenantAdmin);

    // Newest-first: the highest revision (the active one) is rows[0], not a
    // separate activeRevision field — the row list is the single source of
    // that ordering now.
    expect(data.rows.map((r) => r.revision)).toEqual([2, 1]);
    expect(data.rows[0]?.revision).toBe(2);
    expect(data.rows[0]?.note).toBe("tune");
    // Resolved server-side via resolveAuthorLabels — never the raw user id.
    expect(data.rows[0]?.authorLabel).toBe(TENANT_ADMIN_DISPLAY_NAME);
    expect(data.rows[1]?.revision).toBe(1);
    expect(data.rows[1]?.note).toBeNull();
    expect(data.nextCursor).toBeNull();
    // No content field on the revisions row — the history tab only renders/
    // reverts, the writeForm section's own detail query carries active content.
    expect(data.rows.every((r) => !("content" in r))).toBe(true);
    // The highest revision is active; every older revision is not.
    expect(data.rows[0]?.isActive).toBe(true);
    expect(data.rows[1]?.isActive).toBe(false);
  });

  test("plain User is denied on keys, revisions and detail", async () => {
    const plainUser = createTestUser({ id: 88, roles: ["User"] });
    const keysErr = await stack.http.queryErr("prompt-store:query:keys", {}, plainUser);
    expect(keysErr.httpStatus).toBeGreaterThanOrEqual(400);
    expect(keysErr.httpStatus).toBeLessThan(500);
    const revErr = await stack.http.queryErr(
      "prompt-store:query:revisions",
      { promptKey: "x" },
      plainUser,
    );
    expect(revErr.httpStatus).toBeGreaterThanOrEqual(400);
    expect(revErr.httpStatus).toBeLessThan(500);
    const detailErr = await stack.http.queryErr(
      "prompt-store:query:detail",
      { promptKey: "x" },
      plainUser,
    );
    expect(detailErr.httpStatus).toBeGreaterThanOrEqual(400);
    expect(detailErr.httpStatus).toBeLessThan(500);
  });
});

type PromptDetailRow = {
  readonly promptKey: string;
  readonly content: string;
  readonly note: string | null;
  readonly activeNote: string | null;
  readonly revision: number;
  readonly authorLabel: string | null;
  readonly revisionSummary: string;
};

describe("prompt-store — admin detail query", () => {
  test("detail returns the active revision's content and a resolved author label after two edits", async () => {
    const key = "admin:detail";
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "D1" },
      tenantAdmin,
    );
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "D2", note: "second pass" },
      tenantAdmin,
    );

    const data = await stack.http.queryOk<PromptDetailRow | null>(
      "prompt-store:query:detail",
      { promptKey: key },
      tenantAdmin,
    );

    expect(data?.revision).toBe(2);
    expect(data?.content).toBe("D2");
    // note stays null so the editor's writeForm does not copy it onto the next revision.
    expect(data?.note).toBeNull();
    expect(data?.activeNote).toBe("second pass");
    // Resolved server-side via resolveAuthorLabels — never the raw user id.
    expect(data?.authorLabel).toBe(TENANT_ADMIN_DISPLAY_NAME);
    // Locale-neutral: "vN · ISO-date · author", no English words for i18n to translate.
    expect(data?.revisionSummary).toMatch(
      new RegExp(`^v2 · \\d{4}-\\d{2}-\\d{2} · ${TENANT_ADMIN_DISPLAY_NAME}$`),
    );
    expect(data).not.toHaveProperty("status");
  });

  test("detail leaves note null and exposes the active revision's note as activeNote", async () => {
    const key = "admin:detail-note";
    await stack.http.writeOk(
      "prompt-store:write:edit",
      { promptKey: key, content: "N1", note: "first" },
      tenantAdmin,
    );
    const data = await stack.http.queryOk<PromptDetailRow | null>(
      "prompt-store:query:detail",
      { promptKey: key },
      tenantAdmin,
    );
    expect(data?.note).toBeNull();
    expect(data?.activeNote).toBe("first");
  });

  test("detail returns null for a promptKey with no revisions", async () => {
    const data = await stack.http.queryOk<PromptDetailRow | null>(
      "prompt-store:query:detail",
      { promptKey: "admin:never-edited" },
      tenantAdmin,
    );

    expect(data).toBeNull();
  });
});
