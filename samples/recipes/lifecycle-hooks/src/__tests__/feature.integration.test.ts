// Lifecycle Hooks Sample — Integration Test
// Proves: validation rejects bad data, postSave tracks changes

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { SaveContext } from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { expectErrorIncludes } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { articlesFeature, hookLog, reservedSlots } from "../feature";

let stack: TestStack;

const editor = createTestUser({ roles: ["Admin", "Editor"] });

beforeAll(async () => {
  stack = await setupTestStack({ features: [articlesFeature] });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  stack.events.reset();
  hookLog.length = 0;
  reservedSlots.clear();
});

function createArticle(payload: Record<string, unknown>) {
  return stack.http.writeOk<SaveContext>("blog:write:article:create", payload, editor);
}

function createRejected(payload: Record<string, unknown>) {
  return stack.http.writeErr("blog:write:article:create", payload, editor);
}

// Both helpers target version 1: every test updates a freshly created article.
function updateArticle(id: SaveContext["id"], changes: Record<string, unknown>) {
  return stack.http.writeOk<SaveContext>(
    "blog:write:article:update",
    { id, changes, version: 1 },
    editor,
  );
}

function updateRejected(id: SaveContext["id"], changes: Record<string, unknown>) {
  return stack.http.writeErr("blog:write:article:update", { id, changes, version: 1 }, editor);
}

function deleteArticle(id: SaveContext["id"]) {
  return stack.http.writeOk<SaveContext>("blog:write:article:delete", { id }, editor);
}

describe("preSave hook", () => {
  test("a thrown KumikoError rejects the create with its fields and writes nothing", async () => {
    const error = await createRejected({ title: "Empty", isPublished: true });

    expect(error.httpStatus).toBe(422);
    expectErrorIncludes(error, "published_article_needs_content");
    expect(error.details).toMatchObject({ fields: [{ path: "content" }] });
    expect(hookLog.some((entry) => entry.type === "created")).toBe(false);
  });

  test("an update that publishes a draft without content is rejected", async () => {
    const draft = await createArticle({ title: "Draft" });

    const error = await updateRejected(draft.id, { isPublished: true });

    expect(error.httpStatus).toBe(422);
    expectErrorIncludes(error, "published_article_needs_content");
  });

  test("a published article with content passes", async () => {
    await createArticle({ title: "Ready", content: "Body", isPublished: true });
  });
});

describe("validation hook: single handler", () => {
  test("rejects title with banned word", async () => {
    const error = await createRejected({
      title: "Buy cheap SPAM now",
    });

    expectErrorIncludes(error, "title_contains_banned_word");
  });

  test("accepts clean title", async () => {
    const data = await createArticle({
      title: "Clean Article",
    });

    expect(data.isNew).toBe(true);
  });
});

describe("validation hook: multi-handler", () => {
  test("rejects overly long title on create", async () => {
    const error = await createRejected({
      title: "X".repeat(201),
    });

    expectErrorIncludes(error, "title_too_long");
  });

  test("rejects overly long title on update", async () => {
    const created = await createArticle({
      title: "Short",
    });

    const error = await updateRejected(created.id, { title: "Y".repeat(201) });

    expectErrorIncludes(error, "title_too_long");
  });
});

describe("postSave entity hook", () => {
  test("logs create event", async () => {
    await createArticle({
      title: "Hook Test",
    });

    expect(hookLog).toHaveLength(1);
    expect(hookLog[0]?.type).toBe("created");
  });

  test("logs update event with changes", async () => {
    const created = await createArticle({
      title: "Before Update",
    });

    hookLog.length = 0;

    await updateArticle(created.id, { title: "After Update" });

    expect(hookLog).toHaveLength(1);
    expect(hookLog[0]?.type).toBe("updated");
    expect(hookLog[0]?.data["changes"]).toEqual({ title: "After Update" });
  });
});

describe("preDelete + postDelete entity hooks", () => {
  test("postDelete fires after a successful delete", async () => {
    const created = await createArticle({ title: "Doomed" });

    hookLog.length = 0;

    await deleteArticle(created.id);

    expect(hookLog).toHaveLength(1);
    expect(hookLog[0]?.type).toBe("deleted");
    expect(hookLog[0]?.data["id"]).toBe(created.id);
  });

  test("preDelete blocks delete when the article is still published", async () => {
    const created = await createArticle({ title: "Live Article", content: "Body" });
    await updateArticle(created.id, { isPublished: true });

    hookLog.length = 0;

    const error = await stack.http.writeErr(
      "blog:write:article:delete",
      { id: created.id },
      editor,
    );

    expectErrorIncludes(error, "published_article_cannot_be_deleted");

    // postDelete MUST NOT fire when preDelete rolled the tx back
    expect(hookLog.filter((e) => e.type === "deleted")).toHaveLength(0);
  });

  test("preDelete allows delete when article is not published", async () => {
    const created = await createArticle({ title: "Draft Article" });

    hookLog.length = 0;

    await deleteArticle(created.id);

    expect(hookLog.map((e) => e.type)).toEqual(["deleted"]);
  });
});

describe("scheduleAfterRollback", () => {
  test("keeps the outside-transaction reservation when the write commits", async () => {
    await stack.http.writeOk(
      "blog:write:article:reserve-slot",
      { slot: "kept", reject: false },
      editor,
    );

    expect(reservedSlots.has("kept")).toBe(true);
  });

  test("gives the reservation back when the write rolls back", async () => {
    const error = await stack.http.writeErr(
      "blog:write:article:reserve-slot",
      { slot: "released", reject: true },
      editor,
    );

    expectErrorIncludes(error, "slot_rejected");
    expect(reservedSlots.has("released")).toBe(false);
  });
});
