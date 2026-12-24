// The tag catalog of a tenant and what assigning, removing and deleting a tag does. The records
// tagged here are visible to every member; who may tag what is tested in tags-visibility.

import { describe, expect, test } from "bun:test";
import { userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import type { ListAggregateResult } from "@cosmicdrift/kumiko-types/list-aggregate-types";
import { TagsHandlers, TagsQueries } from "../web/constants.ts";
import { contact, note, tagsSuite } from "./tags-stage.ts";

const {
  stack,
  record,
  createTag,
  tags,
  tag,
  assign,
  assignOutcome,
  remove,
  deleteTag,
  listed,
  storedCount,
} = tagsSuite();

describe("changing a tag", () => {
  const original = { name: "Project", color: "#112233", scope: "contact" };
  async function existingTag() {
    const admin = userOfNewTenant();
    const id = await createTag(admin, original);
    expect(await tag(id, admin)).toMatchObject({ ...original, version: 1 });
    return { admin, id, version: 1 };
  }

  test.each([
    ["the name", { name: "Client" }, { name: "Client" }],
    ["the name, without blanks around it", { name: "  Client  " }, { name: "Client" }],
    ["color and scope", { color: "#22cc88", scope: "note" }, { color: "#22cc88", scope: "note" }],
    ["the scope", { scope: "note" }, { scope: "note" }],
    ["the scope to none", { scope: "" }, { scope: "" }],
    ["the color to none", { color: "" }, { color: "" }],
  ])("changes %s and nothing else", async (_what, changes, stored) => {
    const { admin, id, version } = await existingTag();
    await stack.http.writeOk(TagsHandlers.updateTag, { id, version, changes }, admin);
    const expected = { ...original, ...stored, version: version + 1 };
    expect(await tag(id, admin)).toMatchObject(expected);
  });

  test.each([
    ["without any change", {}, "no_changes"],
    ["to a color that is no hex code", { color: "red" }, "invalid_color"],
    ["to an empty name", { name: "" }, "too_small"],
    ["to a blank name", { name: "   " }, "invalid_name"],
    ["to a name over 64 characters", { name: "x".repeat(65) }, "too_big"],
  ])("is refused %s", async (_how, changes, reason) => {
    const { admin, id, version } = await existingTag();
    const refused = await stack.http.writeErr(
      TagsHandlers.updateTag,
      { id, version, changes },
      admin,
    );
    expect(refused.httpStatus).toBe(400);
    expect(JSON.stringify(refused.details)).toContain(reason);
    expect(await tag(id, admin)).toMatchObject({ ...original, version });
  });

  test("is refused without the version it is based on", async () => {
    const { admin, id, version } = await existingTag();
    const payload = { id, changes: { name: "Client" } };
    const refused = await stack.http.writeErr(TagsHandlers.updateTag, payload, admin);
    expect(refused.httpStatus).toBe(400);
    expect(JSON.stringify(refused.details)).toContain("version");
    expect(await tag(id, admin)).toMatchObject({ ...original, version });
  });

  test("is refused when somebody else changed it first", async () => {
    const { admin, id, version } = await existingTag();
    const rename = (name: string) => ({ id, version, changes: { name } });
    await stack.http.writeOk(TagsHandlers.updateTag, rename("First"), admin);
    const refused = await stack.http.writeErr(TagsHandlers.updateTag, rename("Second"), admin);
    expect(refused.httpStatus).toBe(409);
    expect((await tag(id, admin))?.name).toBe("First");
  });

  test("is refused in another tenant, which does not see it", async () => {
    const { admin, id, version } = await existingTag();
    const payload = { id, version, changes: { name: "Taken over" } };
    const refused = await stack.http.writeErr(TagsHandlers.updateTag, payload, userOfNewTenant());
    expect(refused.httpStatus).toBe(404);
    expect(await tag(id, admin)).toMatchObject({ ...original, version });
  });
});

describe("assigning", () => {
  test("links tag and record, to be listed from both sides", async () => {
    const admin = userOfNewTenant();
    const [first, second] = [await record(contact, admin), await record(note, admin)];
    const vip = await createTag(admin);
    const urgent = await createTag(admin, { name: "Urgent" });
    await assign(vip, first, admin);
    await assign(urgent, first, admin);
    await assign(vip, second, admin);

    const tagsOfFirst = await listed(admin, { entityId: first.entityId });
    expect(tagsOfFirst.map(({ tagId }) => tagId).sort()).toEqual([vip, urgent].sort());
    const taggedVip = await listed(admin, { tagId: vip });
    expect(taggedVip).toHaveLength(2);
    expect(taggedVip).toContainEqual(expect.objectContaining({ tagId: vip, ...first }));
    expect(taggedVip).toContainEqual(expect.objectContaining({ tagId: vip, ...second }));
  });

  test("a second time changes nothing", async () => {
    const admin = userOfNewTenant();
    const [vip, on] = [await createTag(admin), await record(contact, admin)];
    const id = await assign(vip, on, admin);
    expect(await assign(vip, on, admin)).toBe(id);
    expect(await listed(admin)).toMatchObject([{ id, tagId: vip }]);
    expect(await storedCount({ tagId: vip })).toBe(1);
  });

  test("again after a removal revives the same assignment", async () => {
    const admin = userOfNewTenant();
    const [vip, on] = [await createTag(admin), await record(contact, admin)];
    const id = await assign(vip, on, admin);
    await remove(vip, on, admin);
    expect(await listed(admin)).toEqual([]);
    expect(await storedCount({ tagId: vip })).toBe(0);

    expect(await assign(vip, on, admin)).toBe(id);
    expect(await listed(admin)).toMatchObject([{ id, tagId: vip }]);
    expect(await storedCount({ tagId: vip })).toBe(1);
  });

  // The two requests can meet at two points, and each is hit by a part of the attempts only.
  test("twice at the same moment succeeds for both and links once", async () => {
    const admin = userOfNewTenant();
    const on = await record(contact, admin);
    for (let attempt = 0; attempt < 20; attempt++) {
      const vip = await createTag(admin);
      const [one, other] = await Promise.all([assign(vip, on, admin), assign(vip, on, admin)]);
      expect(one).toBe(other);
      expect(await listed(admin, { tagId: vip })).toHaveLength(1);
    }
  });

  test("a tag that does not exist is refused", async () => {
    const admin = userOfNewTenant();
    const on = await record(contact, admin);
    expect(await assignOutcome(crypto.randomUUID(), on, admin)).toBe("404 tag_not_found");
    expect(await storedCount(on)).toBe(0);
    expect(await assignOutcome(await createTag(admin), on, admin)).toBe("200");
  });
});

test("removing a tag the record never had succeeds and leaves nothing", async () => {
  const admin = userOfNewTenant();
  const vip = await createTag(admin);
  await remove(vip, await record(contact, admin), admin);
  expect(await storedCount({ tagId: vip })).toBe(0);
});

test("the use of each tag is counted without removed assignments", async () => {
  const admin = userOfNewTenant();
  const urgent = await createTag(admin, { name: "Urgent" });
  const later = await createTag(admin, { name: "Later" });
  const freed = await record(contact, admin);
  for (const on of [freed, await record(contact, admin), await record(note, admin)]) {
    await assign(urgent, on, admin);
  }
  await assign(later, freed, admin);
  await remove(urgent, freed, admin);

  const aggregate = { groupBy: "tagId", measures: [] };
  const { assignmentList } = TagsQueries;
  const { groups } = await stack.http.queryOk<ListAggregateResult>(
    assignmentList,
    { aggregate },
    admin,
  );
  const counts = groups.map(({ key, count }) => [String(key), count]);
  expect(Object.fromEntries(counts)).toEqual({ [urgent]: 2, [later]: 1 });
});

test("deleting a tag takes it off records of every kind, a second time does nothing", async () => {
  const admin = userOfNewTenant();
  const doomed = await createTag(admin);
  const kept = await createTag(admin, { name: "Kept" });
  const tagged = await record(contact, admin);
  await assign(doomed, tagged, admin);
  await assign(doomed, await record(note, admin), admin);
  await assign(kept, tagged, admin);
  expect(await storedCount({ tagId: doomed })).toBe(2);

  for (const _attempt of ["first", "second"]) {
    await deleteTag(doomed, admin);
    expect(await tags(admin)).toMatchObject([{ id: kept }]);
    expect(await storedCount({ tagId: doomed })).toBe(0);
    expect(await listed(admin)).toMatchObject([{ tagId: kept }]);
  }
});

test("a tag that no record carries can be deleted", async () => {
  const admin = userOfNewTenant();
  await deleteTag(await createTag(admin), admin);
  expect(await tags(admin)).toEqual([]);
});

test("another tenant sees neither tags nor assignments", async () => {
  const admin = userOfNewTenant();
  const stranger = userOfNewTenant();
  const id = await createTag(admin, { name: "Kunde Müller" });
  await assign(id, await record(contact, admin), admin);
  expect(await tags(stranger)).toEqual([]);
  expect(await listed(stranger)).toEqual([]);
  expect(await tags(admin)).toMatchObject([{ id, name: "Kunde Müller" }]);
  expect(await listed(admin)).toHaveLength(1);
});

describe("somebody without a role that may tag", () => {
  const open = tagsSuite({ access: { openToAll: { reason: "every member of the tenant tags" } } });

  test("is refused by default", async () => {
    const viewer = userOfNewTenant(["Viewer"]);
    const refused = await stack.http.writeErr(TagsHandlers.createTag, { name: "VIP" }, viewer);
    expect(refused.httpStatus).toBe(403);
  });

  test("tags when the app opens tagging to everybody", async () => {
    const viewer = userOfNewTenant(["Viewer"]);
    const on = await open.record(contact, viewer);
    const id = await open.createTag(viewer);
    await open.assign(id, on, viewer);
    expect(await open.tags(viewer)).toMatchObject([{ id }]);
    expect(await open.listed(viewer)).toMatchObject([{ tagId: id }]);
    await open.remove(id, on, viewer);
    expect(await open.listed(viewer)).toEqual([]);
  });
});
