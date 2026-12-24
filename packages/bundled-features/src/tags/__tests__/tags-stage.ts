import { buildEntityTable, selectMany, type WhereObject } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type EntityDefinition,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  outcomeOf,
  seedRowViaEventStore,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { tagAssignmentEntity } from "../entity.ts";
import { createTagsFeature, type TagsFeatureOptions } from "../feature.ts";
import { TagsHandlers, TagsQueries } from "../web/constants.ts";

export type TaggedRecord = { readonly entityType: string; readonly entityId: string };
type AssignmentRow = TaggedRecord & { readonly id: string; readonly tagId: string };
type AssignmentPage = {
  readonly rows: readonly AssignmentRow[];
  readonly nextCursor: string | null;
  readonly total?: number;
};
type TagRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly color: string | null;
  readonly scope: string | null;
};

const text = () => createTextField({ required: true, personal: false, reason: "test_fixture" });
/** Every member of the tenant sees these two. */
export const contact = createEntity({
  name: "contact",
  table: "tag_test_contacts",
  fields: { name: text() },
});
export const note = createEntity({
  name: "note",
  table: "tag_test_notes",
  fields: { name: text() },
});
/** Only the team in the `team` claim of the caller sees it. */
export const project = createEntity({
  name: "project",
  table: "tag_test_projects",
  fields: { team: text() },
  access: {
    read: {
      TenantMember: {
        kind: "where",
        where: (user, ctx) => ({
          sqlText: `${ctx.tableName}.team = $${ctx.paramStart}`,
          params: [user.claims?.["team"] ?? null],
        }),
      },
    },
  },
});
const taggable = defineFeature("taggable-records", (r) => {
  for (const entity of [contact, note, project]) r.entity(entity);
});

export const assignmentsTable = buildEntityTable(tagAssignmentEntity);

/** Two members of one new tenant who see the projects of their own team only. */
export function twoTeams() {
  const red = { ...userOfNewTenant(["TenantMember"]), claims: { team: "red" } };
  const blue = { ...red, id: crypto.randomUUID(), claims: { team: "blue" } };
  return { red, blue };
}

/** Tags over HTTP, on contacts, notes and projects. */
export function tagsSuite(options: Omit<TagsFeatureOptions, "parents"> = {}) {
  const stack = setupTestStackForSuite(() => ({
    features: [
      createTagsFeature({ ...options, parents: ["contact", "note", "project"] }),
      taggable,
    ],
  }));
  const assignmentPage = (as: SessionUser, where: WhereObject, paging: object = {}) => {
    const [[field, value] = []] = Object.entries(where);
    const payload = { ...(field && { filter: { field, op: "eq", value } }), ...paging };
    return stack.http.queryOk<AssignmentPage>(TagsQueries.assignmentList, payload, as);
  };
  const tags = async (as: SessionUser) =>
    (await stack.http.queryOk<{ rows: readonly TagRow[] }>(TagsQueries.tagList, {}, as)).rows;

  return {
    stack,
    /** A new row of `entity` in the tenant of `owner`. */
    async record(
      entity: EntityDefinition,
      { tenantId }: SessionUser,
      values: Readonly<Record<string, unknown>> = { name: "Record" },
    ): Promise<TaggedRecord> {
      const row = { id: crypto.randomUUID(), tenantId, ...values };
      await seedRowViaEventStore(stack.db, buildEntityTable(entity), row);
      return { entityType: String(entity.name), entityId: String(row.id) };
    },
    createTag: async (as: SessionUser, fields: Partial<TagRow> = {}) =>
      (
        await stack.http.writeOk<{ id: string }>(
          TagsHandlers.createTag,
          { name: "VIP", ...fields },
          as,
        )
      ).id,
    tags,
    async tag(id: string, as: SessionUser): Promise<TagRow | undefined> {
      return (await tags(as)).find((tag) => tag.id === id);
    },

    assign: async (tagId: string, on: TaggedRecord, as: SessionUser) =>
      (await stack.http.writeOk<{ id: string }>(TagsHandlers.assignTag, { tagId, ...on }, as)).id,
    assignOutcome: async (tagId: string, on: TaggedRecord, as: SessionUser) =>
      outcomeOf(await stack.http.write(TagsHandlers.assignTag, { tagId, ...on }, as)),
    remove: (tagId: string, from: TaggedRecord, as: SessionUser) =>
      stack.http.writeOk(TagsHandlers.removeTag, { tagId, ...from }, as),
    removeOutcome: async (tagId: string, from: TaggedRecord, as: SessionUser) =>
      outcomeOf(await stack.http.write(TagsHandlers.removeTag, { tagId, ...from }, as)),
    deleteTag: (id: string, as: SessionUser) =>
      stack.http.writeOk(TagsHandlers.deleteTag, { id }, as),
    deleteOutcome: async (id: string, as: SessionUser) =>
      outcomeOf(await stack.http.write(TagsHandlers.deleteTag, { id }, as)),

    /** The assignments the caller sees, e.g. `listed(user, { tagId })`. */
    listed: async (as: SessionUser, where: WhereObject = {}) =>
      (await assignmentPage(as, where)).rows,
    listedTotal: async (as: SessionUser, where: WhereObject) =>
      (await assignmentPage(as, where, { totalCount: true })).total,
    /** The same, page by page until the server names no next one. */
    async listedPages(as: SessionUser, where: WhereObject, limit: number) {
      const pages: string[][] = [];
      let cursor: string | null | undefined;
      while (cursor !== null && pages.length < 10) {
        const page = await assignmentPage(as, where, { limit, ...(cursor && { cursor }) });
        pages.push(page.rows.map(({ entityId }) => entityId));
        cursor = page.nextCursor;
      }
      return pages;
    },
    /** How many assignments are in force, whoever may see them; a removed one keeps its row. */
    storedCount: async (where: WhereObject) =>
      (await selectMany(stack.db, assignmentsTable, { ...where, isDeleted: false })).length,
  };
}
