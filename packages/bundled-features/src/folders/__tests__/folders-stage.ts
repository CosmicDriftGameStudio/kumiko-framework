// Shared stage of the folders tests: docs of a team as the host entity, filed over HTTP. Every test
// works in a tenant of its own.

import {
  buildEntityTable,
  createEventStoreExecutor,
  createTenantDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  outcomeOf,
  seedRowViaEventStore,
  setupTestStackForSuite,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { folderAssignmentEntity } from "../entity.ts";
import { createFoldersFeature, type FoldersFeatureOptions } from "../feature.ts";
import { FoldersHandlers, FoldersQueries } from "../web/constants.ts";

export const UNKNOWN_FOLDER = "00000000-0000-4000-8000-00000000dead";

const docEntity = createEntity({
  name: "doc",
  table: "folders_test_docs",
  softDelete: true,
  fields: {
    teamId: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
  access: {
    read: {
      TenantAdmin: "all",
      Viewer: "all",
      TenantMember: {
        kind: "where",
        where: (user, ctx) => ({
          sqlText: `${ctx.tableName}.team_id = $${ctx.paramStart}`,
          params: [user.claims?.["team"] ?? null],
        }),
      },
    },
  },
});
const docTable = buildEntityTable(docEntity);
const docExecutor = createEventStoreExecutor(docTable, docEntity, { entityName: "doc" });
export const assignmentTable = buildEntityTable(folderAssignmentEntity);

type FolderRow = {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly version: number;
};
type AssignmentRow = {
  readonly entityId: string;
  readonly entityType: string;
  readonly folderId: string;
};
type Listed<TRow> = { readonly rows: readonly TRow[]; readonly total?: number };

const inTeam = (user: SessionUser, team: string): SessionUser => ({ ...user, claims: { team } });

/** Members of one new tenant; each sees only the docs of their own team. */
export function twoTeams() {
  const member = userOfNewTenant(["TenantMember"]);
  const colleague = () => colleagueOf(member, ["TenantMember"]);
  return {
    red: inTeam(member, "red"),
    redColleague: inTeam(colleague(), "red"),
    blue: inTeam(colleague(), "blue"),
  };
}

export function foldersStage(options: Partial<FoldersFeatureOptions> = {}) {
  const hosts = defineFeature("folders-test-hosts", (r) => {
    r.entity(docEntity);
  });
  const stack = setupTestStackForSuite(() => ({
    features: [createFoldersFeature({ parents: ["doc"], ...options }), hosts],
  }));

  /** A doc of the user's team. */
  async function docOf(user: SessionUser, id: string = crypto.randomUUID()): Promise<string> {
    const teamId = user.claims?.["team"] ?? "red";
    await seedRowViaEventStore(stack.db, docTable, { id, tenantId: user.tenantId, teamId });
    return id;
  }

  async function createFolder(user: SessionUser, name = "Inbox", parentId?: string) {
    const payload = { name, parentId };
    const created = await stack.http.writeOk<{ id: string }>(
      FoldersHandlers.createFolder,
      payload,
      user,
    );
    return created.id;
  }

  const outcome = async (handler: string, payload: object, user: SessionUser) =>
    outcomeOf(await stack.http.write(handler, payload, user));

  const file = (user: SessionUser, entityId: string, folderId: string, entityType = "doc") =>
    outcome(FoldersHandlers.setFolder, { folderId, entityType, entityId }, user);

  /** A new doc of the user in this folder. */
  async function filedDoc(user: SessionUser, folderId: string): Promise<string> {
    const doc = await docOf(user);
    const answer = await file(user, doc, folderId);
    if (answer !== "200") throw new Error(`filing a doc answered ${answer}`);
    return doc;
  }

  return {
    stack,
    docOf,
    createFolder,
    outcome,
    file,
    filedDoc,
    unfile: (user: SessionUser, entityId: string, entityType = "doc") =>
      outcome(FoldersHandlers.clearFolder, { entityType, entityId }, user),
    deleteFolder: (user: SessionUser, id: string) =>
      outcome(FoldersHandlers.deleteFolder, { id }, user),

    async folders(user: SessionUser): Promise<readonly FolderRow[]> {
      const list = FoldersQueries.folderList;
      return (await stack.http.queryOk<Listed<FolderRow>>(list, {}, user)).rows;
    },

    /** The assignments with this value that the user may see. */
    assignments(user: SessionUser, field: "entityId" | "folderId", value: string) {
      const payload = { filter: { field, op: "eq", value }, totalCount: true };
      const list = FoldersQueries.assignmentList;
      return stack.http.queryOk<Listed<AssignmentRow>>(list, payload, user);
    },

    /** Doc id and folder id of every active assignment of the tenant, past all read rules. */
    async stored({ tenantId }: SessionUser): Promise<readonly (readonly [unknown, unknown])[]> {
      const active = { tenantId, isDeleted: false };
      const rows = await selectMany(stack.db, assignmentTable, active);
      return rows.map((row) => [row["entityId"], row["folderId"]]);
    },

    /** Docs are soft-deleted, so only a forget removes the row itself. */
    async removeDoc(how: "delete" | "forget", { tenantId }: SessionUser, id: string) {
      const db = createTenantDb({ db: stack.db, tenantId });
      const removed = await docExecutor[how]({ id }, createSystemUser(tenantId), db);
      if (!removed.isSuccess) throw new Error(`${how} doc failed: ${removed.error.code}`);
    },
  };
}
