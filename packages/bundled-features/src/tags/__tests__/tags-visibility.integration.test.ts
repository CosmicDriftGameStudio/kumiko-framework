// Whoever does not see a record can neither tag it nor learn that it carries a tag. That holds
// without any option of the tags feature; its `ownership` rules only narrow it further.

import { describe, expect, test } from "bun:test";
import { buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { from, type SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  deleteRowViaEventStore,
  seedRowViaEventStore,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { assignmentsTable, contact, project, tagsSuite, twoTeams } from "./tags-stage.ts";

const {
  stack,
  record,
  createTag,
  tag,
  assign,
  assignOutcome,
  remove,
  removeOutcome,
  deleteTag,
  deleteOutcome,
  listed,
  listedTotal,
  listedPages,
  storedCount,
} = tagsSuite();

const projectOf = (member: SessionUser) => record(project, member, member.claims);

describe("assigning and removing", () => {
  test("a project of another team is refused, one's own is not", async () => {
    const { red, blue } = twoTeams();
    const [vip, ofRed] = [await createTag(red), await projectOf(red)];
    expect(await assignOutcome(vip, ofRed, blue)).toBe("404 project_not_found");
    expect(await storedCount(ofRed)).toBe(0);
    expect(await assignOutcome(vip, ofRed, red)).toBe("200");
    expect(await storedCount(ofRed)).toBe(1);

    expect(await removeOutcome(vip, ofRed, blue)).toBe("404 project_not_found");
    expect(await storedCount(ofRed)).toBe(1);
    await remove(vip, ofRed, red);
    expect(await storedCount(ofRed)).toBe(0);
  });

  test("the refusal does not tell whether the project carries the tag", async () => {
    const { red, blue } = twoTeams();
    const [vip, tagged, untagged] = [
      await createTag(red),
      await projectOf(red),
      await projectOf(red),
    ];
    await assign(vip, tagged, red);
    // Removing a tag that is not there succeeds otherwise, so only the order of checks hides it.
    expect(await removeOutcome(vip, untagged, blue)).toBe("404 project_not_found");
    expect(await removeOutcome(vip, tagged, blue)).toBe("404 project_not_found");
    expect(await removeOutcome(vip, untagged, red)).toBe("200");
  });

  test("a record of an unknown kind or with a malformed id is refused", async () => {
    const { red } = twoTeams();
    const [vip, ofRed] = [await createTag(red), await projectOf(red)];
    const unknownKind = { ...ofRed, entityType: "totally-unknown-entity" };
    const malformed = { ...ofRed, entityId: "not-a-uuid" };
    expect(await assignOutcome(vip, unknownKind, red)).toBe("404 totally_unknown_entity_not_found");
    expect(await removeOutcome(vip, unknownKind, red)).toBe("404 totally_unknown_entity_not_found");
    expect(await assignOutcome(vip, malformed, red)).toBe("404 project_not_found");
    expect(await assignOutcome(vip, ofRed, red)).toBe("200");
  });
});

describe("the list of assignments", () => {
  /** One tag on four projects of the red and three of the blue team. */
  async function mixedTeams() {
    const { red, blue } = twoTeams();
    const tagId = await createTag(red);
    async function taggedProjects(member: SessionUser, count: number) {
      const ids: string[] = [];
      while (ids.length < count) {
        const own = await projectOf(member);
        await assign(tagId, own, member);
        ids.push(own.entityId);
      }
      return ids.sort();
    }
    const ofRed = await taggedProjects(red, 4);
    return { red, blue, tagId, ofRed, ofBlue: await taggedProjects(blue, 3) };
  }

  test("shows the tags of a project to its team only", async () => {
    const { red, blue } = twoTeams();
    const [vip, ofRed] = [await createTag(red), await projectOf(red)];
    await assign(vip, ofRed, red);
    const { entityId } = ofRed;
    expect(await listed(red, { entityId })).toMatchObject([{ tagId: vip, entityId }]);
    expect(await listedPages(blue, { entityId }, 10)).toEqual([[]]);
  });

  test("counts what the caller sees, and hands out full pages of exactly that", async () => {
    const { red, blue, tagId, ofRed, ofBlue } = await mixedTeams();
    expect(await listedTotal(red, { tagId })).toBe(4);
    expect(await listedTotal(blue, { tagId })).toBe(3);

    // Filtering after the query would leave gaps in the pages before the last.
    const pagesOfRed = await listedPages(red, { tagId }, 3);
    expect(pagesOfRed.map(({ length }) => length)).toEqual([3, 1]);
    expect(pagesOfRed.flat().sort()).toEqual(ofRed);
    const pagesOfBlue = await listedPages(blue, { tagId }, 2);
    expect(pagesOfBlue.map(({ length }) => length)).toEqual([2, 1]);
    expect(pagesOfBlue.flat().sort()).toEqual(ofBlue);
  });

  test("shows nobody an assignment to a kind of record that no longer exists", async () => {
    const { red, blue } = twoTeams();
    const gone = { entityType: "not-a-registered-entity", entityId: crypto.randomUUID() };
    const { tenantId } = red;
    const orphan = { id: crypto.randomUUID(), tenantId, tagId: await createTag(red), ...gone };
    await seedRowViaEventStore(stack.db, assignmentsTable, orphan);
    expect(await storedCount(gone)).toBe(1);
    for (const member of [red, blue]) {
      expect(await listed(member, { entityId: gone.entityId })).toEqual([]);
      expect(await listedTotal(member, { entityId: gone.entityId })).toBe(0);
    }
  });
});

describe("deleting a tag", () => {
  test("is refused to both teams while each has a project with it", async () => {
    const { red, blue } = twoTeams();
    const shared = await createTag(red);
    for (const member of [red, blue]) await assign(shared, await projectOf(member), member);
    for (const member of [red, blue]) {
      expect(await deleteOutcome(shared, member)).toBe("422 tag_in_use_on_hidden_records");
      expect(await storedCount({ tagId: shared })).toBe(2);
      expect(await tag(shared, member)).toBeDefined();
    }
  });

  test("succeeds when the other projects with it are deleted", async () => {
    const { red, blue } = twoTeams();
    const [vip, ofBlue] = [await createTag(red), await projectOf(blue)];
    await assign(vip, await projectOf(red), red);
    await assign(vip, ofBlue, blue);
    expect(await deleteOutcome(vip, red)).toBe("422 tag_in_use_on_hidden_records");
    const projects = {
      table: buildEntityTable(project),
      entity: project,
      entityName: "project",
    };
    const { tenantId } = blue;
    await deleteRowViaEventStore(stack.db, projects, { id: ofBlue.entityId }, { tenantId });

    await deleteTag(vip, red);
    expect(await storedCount({ tagId: vip })).toBe(0);
    expect(await tag(vip, red)).toBeUndefined();
  });
});

describe("a write rule on the assignments", () => {
  const ruled = tagsSuite({ ownership: { write: { TenantMember: from("user:id", "entityId") } } });

  test("covers assigning, removing and assigning again", async () => {
    const owner = userOfNewTenant(["TenantMember"]);
    const other = colleagueOf(owner, ["TenantMember"]);
    const vip = await ruled.createTag(owner);
    // Everybody sees the contact; only the user with its id may tag it.
    const on = await ruled.record(contact, owner, { id: owner.id, name: "Owner" });

    expect(await ruled.assignOutcome(vip, on, other)).toBe("422 ownership_denied");
    expect(await ruled.storedCount(on)).toBe(0);
    await ruled.assign(vip, on, owner);
    expect(await ruled.storedCount(on)).toBe(1);

    expect(await ruled.removeOutcome(vip, on, other)).toBe("422 ownership_denied");
    expect(await ruled.storedCount(on)).toBe(1);
    await ruled.remove(vip, on, owner);
    expect(await ruled.storedCount(on)).toBe(0);

    expect(await ruled.assignOutcome(vip, on, other)).toBe("422 ownership_denied");
    expect(await ruled.storedCount(on)).toBe(0);
  });
});

describe("a read rule on the assignments", () => {
  // Lets the caller see assignments to the kind of record in their `kind` claim.
  const ruled = tagsSuite({
    ownership: {
      read: {
        TenantMember: {
          kind: "where",
          where: (user, ctx) => ({
            sqlText: `${ctx.tableName}.entity_type = $${ctx.paramStart}`,
            params: [user.claims?.["kind"] ?? null],
          }),
        },
      },
    },
  });

  test("applies on top of the visibility of the record", async () => {
    const { red, blue } = twoTeams();
    const member = { ...red, claims: { team: "red", kind: "project" } };
    const otherKind = { ...red, claims: { team: "red", kind: "contact" } };
    const otherTeam = { ...blue, claims: { team: "blue", kind: "project" } };
    const vip = await ruled.createTag(member);
    await ruled.assign(vip, await ruled.record(project, member, { team: "red" }), member);
    expect(await ruled.listed(member)).toMatchObject([{ tagId: vip }]);
    expect(await ruled.listed(otherKind)).toEqual([]);
    expect(await ruled.listed(otherTeam)).toEqual([]);
  });
});
