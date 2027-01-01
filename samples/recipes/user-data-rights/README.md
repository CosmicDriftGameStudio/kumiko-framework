# GDPR data export and deletion example

GDPR-compliant domain wiring in ~5 lines: `r.applyExtension({ name: EXT_USER_DATA, … })`
hooks any entity into the forget cron, export ZIP, and magic-link pipeline.
You write two hooks per entity — the framework runs the rest.

## What it shows

A minimal notes domain with GDPR Art. 15+17+20 integrated without hand-written
forget logic:

```ts illustration
const exportNotes: UserDataExportHook = async (ctx) => {
  const rows = await selectMany<NoteRow>(ctx.db, notesTable, {
    tenantId: ctx.tenantId,
    authorId: ctx.userId,
  });
  if (rows.length === 0) return null;
  return {
    entity: "note",
    rows: rows.map((row) => ({ id: row.id, title: row.title, body: row.body ?? "" })),
  };
};

const deleteNotes: UserDataDeleteHook = async (ctx, strategy) => {
  const where = { tenantId: ctx.tenantId, authorId: ctx.userId };
  if (strategy === "anonymize") await updateMany(ctx.db, notesTable, { authorId: null }, where);
  else await deleteMany(ctx.db, notesTable, where);
};

r.applyExtension({ name: EXT_USER_DATA, entity: "note", export: exportNotes, delete: deleteNotes });
```

## What runs automatically

| Article      | What happens                                   | Trigger                                |
| ------------ | ---------------------------------------------- | -------------------------------------- |
| Art. 15 + 20 | Notes snippet in export ZIP + magic-link email | `runUserExport` (via `request-export`) |
| Art. 17      | Notes deleted or anonymized after grace        | `runForgetCleanup` cron                |
| Art. 18      | Restriction blocks login while active          | Auth middleware                        |
| Operator     | Brute-force detection on magic-link endpoint   | Edge rate-limit + audit log            |

A tenant admin can start both requests for a member of the tenant: `request-export-for-user` and `request-deletion-for-user` (payload `{ userId }`). The export link and the deletion cancel mail go to the member, and a member of several tenants is refused for deletion (`member_of_other_tenants`). Apps opt in to the matching entries in the team list with `createTenantFeature({ memberRowActions: DATA_RIGHTS_MEMBER_ROW_ACTIONS })`.

Apps that let only admins start these requests set `createUserDataRightsFeature({ selfService: false })` and `createUserProfileFeature({ accountDeletionRequest: false })`. That drops the privacy-center screen and the member's own `request-export` / `request-deletion` and the anonymous `request-deletion-by-email` / `confirm-deletion-by-token`; cancelling a deletion (also through the cancel link) and downloading the export keep working.

## Strategy-aware delete

`retention.policyFor("note")` resolves per entity:

| Profile              | Strategy                    | Effect                                        |
| -------------------- | --------------------------- | --------------------------------------------- |
| `eu-dsgvo` (default) | `delete`                    | Notes hard-deleted                            |
| `de-hr-dsgvo-hgb`    | `anonymize` for HR entities | `authorId=null`, row kept for multi-user refs |

The integration test pins both paths.

## Event-sourced entities

For an entity whose rows go through the executor, `forgetOwnRowsDeleteHook` from
`@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults` replaces the hand-written loop. It
forgets every row that names the user in one of `ownerFields` (default `userId`), trashed rows
included, under both strategies. The recipe's `mute` entity uses `userId` and `mutedUserId`.

## Flow

1. User creates notes → rows stored with `authorId`.
2. `request-export` queues job → `runUserExport` bundles user + note rows.
3. `request-deletion` → grace period from compliance profile.
4. `runForgetCleanup` calls your `delete` hook with resolved strategy. `crypto-shredding:write:forget-subject` calls the same hooks at once, without a grace period.

## Tests

Needs the Postgres from the repo root's `docker-compose.yml` (`docker compose up -d`); `TEST_DATABASE_URL` defaults to `postgresql://kumiko:kumiko@localhost:15432/kumiko_test`.

```bash
bun test src/__tests__/feature.integration.test.ts
```

Step-by-step proof:

1. Alice creates 2 notes → export bundle includes note snippet
2. Deletion + expired grace → `runForgetCleanup` removes all notes
3. Strategy `anonymize` → `authorId=null`, title/body remain
4. Deletion + expired grace → every mute Alice set or received is forgotten, other users' mutes and other tenants stay
5. A tenant admin arms Alice's deletion with `request-deletion-for-user` (apps that switch the privacy self-service off); the forget cron then removes her notes the same way

## Retention with files

`runRetentionCleanup` is exported for app tests. A `hardDelete` entity with a file field loses
its bytes (and derivatives), its `file_refs` row and then the row itself; a storage error keeps
the row and reports `file_delete_failed` in `skipped`. `src/retained-docs.ts` holds the entity,
`src/__tests__/retention-files.integration.test.ts` drives the run with only public imports:

```ts illustration
import { runRetentionCleanup } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createFileContext } from "@cosmicdrift/kumiko-framework/files";

const result = await runRetentionCleanup({
  db: stack.db,
  registry: stack.registry,
  tenantId,
  preloadedTenantPreset: null,
  now: getTemporal()
    .Now.instant()
    .add({ hours: 31 * 24 }), // keepFor 30d + 1 day
  files: createFileContext(() => Promise.resolve(provider)), // the stack's storage provider
});
// result.hardDeleted === 1, bytes and file_refs row gone
```

## Stream retention for short-lived state

An entity that holds technical state (previews, run state) declares `streamRetention: { keepFor: "30d" }`. The job `data-retention:job:stream-retention` deletes every stream of that entity whose newest event is older than `keepFor`, together with the rows a rebuild would no longer recreate. Counters belong in an `r.storeTable` written with `ctx.db.upsert(..., { increment })` instead of an event per hit. `src/preview-snapshots.ts` holds the entity and `src/__tests__/stream-retention.integration.test.ts` drives the run with `runStreamRetention`.

## Full app vs this recipe

|       | This recipe           | [user-data-rights-demo](/en/samples/apps-user-data-rights-demo/) |
| ----- | --------------------- | ---------------------------------------------------------------- |
| Scope | One hook pattern      | Runnable app + todos + files                                     |
| Boot  | Integration test only | `bun dev` on port 4291                                           |

## Dependencies

```ts illustration
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { createUserDataRightsDefaultsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights-defaults";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";

export const features = [
  createDataRetentionFeature(),
  createComplianceProfilesFeature(),
  createUserDataRightsFeature(),
  createUserDataRightsDefaultsFeature(),
  notesFeature,
];
```

`src/operator-screens.ts` adds a nav entry for an inspector screen that ships
without one.
