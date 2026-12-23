import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  type EntityDefinition,
  type SessionUser,
  type UserDataExportHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import {
  outcomeOf,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack, TestStackOptions } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { noteEntryTable } from "../executor.ts";
import { createNotesHistoryFeature, type NotesHistoryFeatureOptions } from "../feature.ts";
import { NotesHistoryHandlers, NotesHistoryQueries } from "../web/constants.ts";

export type NoteHost = { readonly entityType: string; readonly entityId: string };
type NoteRow = NoteHost & {
  readonly id: string;
  readonly body: string;
  readonly authorId: string;
  readonly authorName: string | null;
};
type NoteFields = Readonly<Record<string, unknown>> & { readonly body?: string };

const text = () => createTextField({ required: true, personal: false, reason: "test_fixture" });
const hostEntity = (name: string, options: Pick<EntityDefinition, "idType"> = {}) =>
  createEntity({ name, table: `note_test_${name}s`, fields: { name: text() }, ...options });

/** Every member of the tenant sees it. */
export const contact = hostEntity("contact");
/** Only the retention preset of a compliance profile protects it. */
export const invoice = hostEntity("invoice");
/** Its row rules admit every member, its only query handler just the TenantAdmin. */
export const budget = hostEntity("budget");
const ticket = hostEntity("ticket", { idType: "serial" });
/** Only the team in the `team` claim of the caller sees it. */
export const project = createEntity({
  name: "project",
  table: "note_test_projects",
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
/** Which team a host belongs to, for rules on the note rows that look it up in a subquery. */
export const hostTeam = createEntity({
  name: "host-team",
  table: "note_test_host_teams",
  fields: { entityId: text(), team: text() },
});

export const noteHosts = defineFeature("note-hosts", (r) => {
  for (const entity of [contact, invoice, budget, ticket, project, hostTeam]) r.entity(entity);
  r.queryHandler({
    name: "budget:list",
    schema: z.object({}),
    access: { roles: ["TenantAdmin"] },
    handler: async () => ({ rows: [], nextCursor: null }),
  });
});

/** Notes over HTTP on a stack that mounts `noteHosts`. */
export function notesOn(stack: TestStack) {
  const write = ({ body = "note", ...fields }: NoteFields, host: NoteHost, as: SessionUser) =>
    stack.http.write(NotesHistoryHandlers.addNote, { ...host, body, ...fields }, as);
  const query = (as: SessionUser, host: NoteHost | undefined, totalCount: boolean) => {
    const filter = host && { field: "entityId", op: "eq", value: host.entityId };
    const payload = { ...(filter && { filter }), ...(totalCount && { totalCount }) };
    return stack.http.queryOk<{ rows: readonly NoteRow[]; total?: number }>(
      NotesHistoryQueries.noteList,
      payload,
      as,
    );
  };
  const list = async (as: SessionUser, host?: NoteHost) => (await query(as, host, false)).rows;

  return {
    /** A new row of `entity` in the tenant of `owner`. */
    async host(
      entity: EntityDefinition,
      owner: SessionUser,
      values: Readonly<Record<string, unknown>> = { name: "Host" },
    ): Promise<NoteHost> {
      const row = { id: crypto.randomUUID(), tenantId: owner.tenantId, ...values };
      await seedRowViaEventStore(stack.db, buildEntityTable(entity), row);
      return { entityType: entity.name, entityId: String(row.id) };
    },
    /** The id of a note that must be accepted. */
    async addNote(host: NoteHost, as: SessionUser, fields: NoteFields = {}): Promise<string> {
      const response = await write(fields, host, as);
      if (!response.ok) throw new Error(`note refused: ${await response.text()}`);
      return (await response.json()).data.id;
    },
    noteOutcome: async (host: NoteHost, as: SessionUser, fields: NoteFields = {}) =>
      outcomeOf(await write(fields, host, as)),

    list,
    bodyOf: async (id: string, as: SessionUser) =>
      (await list(as)).find((note) => note.id === id)?.body,
    /** The hosts of the notes the caller sees, with the total the list reports. */
    async visible(as: SessionUser, host?: NoteHost) {
      const { rows, total } = await query(as, host, true);
      return { hosts: rows.map(({ entityId }) => entityId), total };
    },
    /** How many notes the host has, whoever may see them. */
    storedCount: async ({ entityId }: NoteHost) =>
      (await selectMany(stack.db, noteEntryTable, { entityId })).length,

    exported: (hook: UserDataExportHook, { id: userId, tenantId }: SessionUser) =>
      hook({
        db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
        registry: stack.registry,
        tenantId,
        userId,
      }),
  };
}

/** A stack with nothing but the notes and their hosts. */
export function notesSuite(
  options: NotesHistoryFeatureOptions,
  { features = [], ...stackOptions }: Partial<TestStackOptions> = {},
) {
  const stack = setupTestStackForSuite(() => ({
    ...stackOptions,
    features: [...features, createNotesHistoryFeature(options), noteHosts],
  }));
  return { stack, ...notesOn(stack) };
}
