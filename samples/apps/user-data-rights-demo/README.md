# User-Data-Rights Demo

A to-do app with the GDPR rights built in: users export their data, freeze their account and delete it.

Sample app showing how a Kumiko app wires **user-data-rights** (GDPR
Art. 15+17+18+20) into a custom domain — here a tiny todo-list. The
domain feature only registers an `EXT_USER_DATA` hook per entity; export
bundling, forget cleanup, restriction and audit-log come from
`user-data-rights` itself.

The sample doubles as **living documentation** for the pattern: read
the integration test top-to-bottom and you've understood the contract.

## Start

You see the privacy page where a user exports, freezes or deletes their own account.

From the repo root:

```bash
bun install
docker compose up -d --wait postgres redis
cd samples/apps/user-data-rights-demo
bun run dev
```

Open [http://localhost:4291](http://localhost:4291). Sign in as `admin@user-data-rights.local` with password `changeme`.

Port 15432 or 16379 already taken? Start the containers on other ports and tell the app where they are:

```bash
KUMIKO_PG_PORT=25432 KUMIKO_REDIS_PORT=26379 docker compose up -d --wait postgres redis
export TEST_DATABASE_URL=postgresql://kumiko:kumiko@localhost:25432/kumiko_test
export REDIS_URL=redis://localhost:26379
```

Things to try first:

- Click Request data export.
- Open Sessions to see your sign-ins.
- Run the test from [Demo story as a test](#demo-story-as-a-test) to watch export and deletion from start to end.

## What the demo does

A tiny todo app where each user has private todos. The demo proves that
GDPR requests work end-to-end:

| Article        | Endpoint / Runner                         | What it does                                                                                                                                                                                                          |
| -------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Art. 15**    | `user-data-rights:query:my-audit-log`     | User sees own framework events (auth, deletion-request, restriction). Domain entities like todos appear in the **export bundle** (Art. 20), not the audit-log — only handlers using `ctx.events.append` show up here. |
| **Art. 15+20** | `user-data-rights:write:request-export`   | ZIP with user-profile + fileRefs + todos + signed download magic-link                                                                                                                                                 |
| **Art. 17**    | `user-data-rights:write:request-deletion` | Soft-delete with grace period; cron anonymizes user + deletes todos                                                                                                                                                   |
| **Art. 18**    | `user-data-rights:write:restrict-account` | Auth-middleware blocks logins until lift-restriction                                                                                                                                                                  |

The demo mounts `createUserDataRightsFeature()` without a `sendExportReadyEmail`
callback, so no export email is sent. The export job and its download token are in
the tables `read_export_jobs` and `read_export_download_tokens`. To send real email,
pass the callback (see `UserDataRightsOptions.sendExportReadyEmail`).

To try deletion without waiting for the grace period, set the user's
`grace_period_end` to the past in the database and run the `run-forget-cleanup` job.

## Architecture in 3 layers

```
┌──────────────────────────────────────────────────────────────┐
│ src/feature.ts                                               │
│   todos:write:create     (per-user todo)                     │
│   todos:query:list       (own todos)                         │
│   r.applyExtension({ name: EXT_USER_DATA, entity: "todo",    │
│     export: ctx → { entity:"todo", rows:[...] },             │
│     delete: ctx → DELETE WHERE author_id = userId            │
│   })                                                         │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ src/run-config.ts                                            │
│   APP_FEATURES = [auth-foundation, sessions,                 │
│                   data-retention, compliance-profiles,       │
│                   files-foundation, file-provider-inmemory,  │
│                   files, user-data-rights,                   │
│                   user-data-rights-defaults, todos]          │
└──────────────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────────────┐
│ bundled-features (no code in the app)                        │
│   user-data-rights          GDPR pipeline + handlers        │
│   user-data-rights-defaults Default-Hooks for user + fileRef │
│   compliance-profiles       Region profiles (eu-dsgvo)       │
│   data-retention            Retention policies               │
│   files / file-provider-*   File-Refs + Storage              │
└──────────────────────────────────────────────────────────────┘
```

## Demo story as a test

The most thorough doc is the integration test itself:

From the repo root, with the containers running:

```bash
bun --config=bunfig.integration.toml test samples/apps/user-data-rights-demo
```

`src/__tests__/user-data-rights-demo.integration.test.ts` boots the full
dispatcher + DB and walks through:

- User creates 2 todos
- `runUserExport` returns a bundle with user + todo entries (todos appear
  because `todosFeature` registered the `EXT_USER_DATA` hook)
- `request-deletion` flips the user to `DeletionRequested`
- After grace expires, the registered `run-forget-cleanup` cron deletes
  the todos and anonymizes the user — _the framework never had to know
  about todos specifically_

Read the test top-to-bottom — it's written as a living doc.

## Going to production (persistent storage)

The demo mounts `file-provider-inmemory` so it runs without S3 credentials —
but exports live in process memory and are **lost on restart** (the download
then 500s). For a real deploy, swap to the persistent provider in
`src/run-config.ts`:

```ts illustration
// import { createFileProviderS3Feature } from "@cosmicdrift/kumiko-bundled-features/file-provider-s3";
// APP_FEATURES: createFileProviderInMemoryFeature() -> createFileProviderS3Feature({ fromEnv: true })
```

Then set `S3_BUCKET` / `S3_REGION` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` (plus
optional `S3_ENDPOINT` for Hetzner/S3-compatible stores) and the app override
`file-foundation:config:provider = "s3-env"`.

Set them where you deploy: `bun run dev` removes provider keys such as
`S3_ACCESS_KEY` on purpose, so a local start never writes to a real bucket.

## Adding your own domain

To add another GDPR-compliant entity to the demo:

```ts illustration
// In your feature:
r.applyExtension({ name: EXT_USER_DATA, entity: "your-entity",
  export: async (ctx) => {
    // ctx.db, ctx.tenantId, ctx.userId
    const rows = await ctx.db.select(...).where(authorId = ctx.userId);
    return rows.length ? { entity: "your-entity", rows } : null;
  },
  delete: async (ctx, strategy) => {
    if (strategy === "delete") {
      await ctx.db.delete(...).where(authorId = ctx.userId);
    } else {
      // anonymize: keep row, null out PII columns
      await ctx.db.update(...).set({ authorId: null }).where(...);
    }
  },
});
```

That's it — your entity is now part of the export bundle and gets
cleaned by the forget cron. No changes to `user-data-rights` needed.

## Key files

- **`src/feature.ts`** — the todos domain with EXT_USER_DATA hooks. Read
  this to understand what an app-author needs to write.
- **`src/run-config.ts`** — feature composition (which bundled-features
  the demo mounts).
- **`src/__tests__/user-data-rights-demo.integration.test.ts`** — the played-
  out story (create todos → export → request-deletion → forget cron).

## Related samples

- `samples/apps/cap-billing-demo` — tier-engine + cap-counter + mail-
  foundation for billing-driven feature gates.
