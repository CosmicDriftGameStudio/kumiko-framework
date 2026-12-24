import { describe, expect, test } from "bun:test";
import {
  FOLDER_A1,
  FOLDER_A2,
  FOLDER_B1,
  filesByKindMetric,
  filesCountMetric,
  filesInFolderTreeMetric,
  filesWithForeignIdsMetric,
  metricsSuite,
  TENANT_A,
  TENANT_B,
  userIn,
} from "./metrics-fixtures.ts";

const { read, readAll, statusOf } = metricsSuite([
  filesCountMetric,
  filesByKindMetric,
  filesInFolderTreeMetric,
  filesWithForeignIdsMetric,
]);
const adminA = userIn(TENANT_A);
const adminB = userIn(TENANT_B);

describe("metrics filter passthrough", () => {
  // Folder A2 also holds an archived file: the metric's own where stays in force.
  test.each([
    ["without a filter tenant A counts its own files", adminA, {}, 3],
    ["without a filter tenant B counts its own files", adminB, {}, 4],
    ["an own folder narrows", adminA, { folderId: FOLDER_A1 }, 2],
    ["an own folder with an archived file narrows", adminA, { folderId: FOLDER_A2 }, 1],
    ["a folder of tenant B is empty for A", adminA, { folderId: FOLDER_B1 }, 0],
    ["a folder of tenant A is empty for B", adminB, { folderId: FOLDER_A1 }, 0],
    ["an empty string is no filter", adminA, { folderId: "" }, 3],
    ["null is no filter", adminA, { folderId: null }, 3],
  ])("%s", async (_case, user, payload, value) => {
    expect((await read(user, filesCountMetric, payload)).value).toBe(value);
  });

  test("a value of the wrong type is a validation error, not a Postgres 500", async () => {
    expect(await statusOf(adminA, filesCountMetric, { folderId: "not-a-uuid" })).toBe(400);
  });

  test.each(["big", "2x", "1.5", 1.5, "2147483648", 2147483648])(
    "an integer column rejects %p as a validation error",
    async (sizeClass) => {
      expect(await statusOf(adminB, filesByKindMetric, { sizeClass })).toBe(400);
    },
  );

  test.each([2, "2"])("an integer column accepts %p", async (sizeClass) => {
    expect((await read(adminB, filesByKindMetric, { sizeClass })).value).toBe(3);
  });

  test("filters apply to grouped rows and combine with each other", async () => {
    const groups = async (payload: Record<string, unknown>) =>
      (await read(adminA, filesByKindMetric, payload)).rows.map(({ key, value }) => [key, value]);
    expect(await groups({})).toEqual([
      ["pdf", 2],
      ["png", 1],
    ]);
    expect(await groups({ folderId: FOLDER_A1, kind: "pdf" })).toEqual([["pdf", 1]]);
  });

  test.each([
    [{}, 7],
    [{ folderId: FOLDER_B1 }, 4],
    [{ folderId: FOLDER_B1, tenantId: TENANT_A }, 0],
  ])("across all tenants %p counts %i", async (payload, value) => {
    expect((await readAll(filesCountMetric, payload)).value).toBe(value);
  });
});

describe("metrics filter resolvers", () => {
  // The resolver reads through the caller's scope, so foreign assignments stay invisible to it.
  test.each([
    ["no filter", adminA, {}, 3],
    ["an empty string", adminA, { treeFolderId: "" }, 3],
    ["a folder with a subfolder", adminA, { treeFolderId: FOLDER_A1 }, 3],
    ["a folder without assignments", adminA, { treeFolderId: FOLDER_A2 }, 0],
    ["a folder of another tenant", adminA, { treeFolderId: FOLDER_B1 }, 0],
    ["the same folder for its own tenant", adminB, { treeFolderId: FOLDER_B1 }, 4],
  ])("%s", async (_case, user, payload, value) => {
    expect((await read(user, filesInFolderTreeMetric, payload)).value).toBe(value);
  });

  test("a resolver returning foreign ids cannot widen beyond the tenant scope", async () => {
    expect((await read(adminA, filesWithForeignIdsMetric, { anyFolder: "x" })).value).toBe(0);
    expect((await read(adminB, filesWithForeignIdsMetric, { anyFolder: "x" })).value).toBe(4);
  });

  test("an invalid payload value is a validation error", async () => {
    expect(await statusOf(adminA, filesInFolderTreeMetric, { treeFolderId: "nope" })).toBe(400);
  });
});
