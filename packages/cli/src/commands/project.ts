import { getStringFlag, parseArgs } from "@cosmicdrift/kumiko-framework/arg-parser";
import { wireKmsFromEnv } from "./kms-wiring";
import { loadAppConfigWithDatabaseUrl } from "./load-app-config";
import type { CliCommand, CliCommandContext } from "./types";

const PROJECTION_STATE_TABLE = "public.kumiko_projections";
const PROJECT_SUBCOMMANDS = ["list", "status", "rebuild", "dead-letters"] as const;
type ProjectSubcommand = (typeof PROJECT_SUBCOMMANDS)[number];

function isProjectSubcommand(value: string | undefined): value is ProjectSubcommand {
  return PROJECT_SUBCOMMANDS.some((known) => known === value);
}

export const projectCommand: CliCommand = {
  id: "project",
  description: "Manage projections (list | status <name> | rebuild <name>)",
  help: "Reads kumiko.config.ts in cwd, builds the registry, dispatches against the\nprojection-state table in DATABASE_URL.\n\nSubcommands:\n  list                 List all projections and their state\n  status <name>        Show detail state for one projection\n  rebuild <name> [--allow-plaintext-pii <reason>]\n                       Full rebuild + report; needs the crypto env for PII apps\n  dead-letters [<projection>]\n                       List events quarantined by a skipApplyErrors rebuild\n  dead-letters replay <id> [--force]\n                       Re-apply one quarantined event after the fix; the entry is removed on success.\n                       Refused while the aggregate has later events this projection applies\n                       (full rebuild needed); --force overrides that",
  run: async (ctx) => {
    const sub = ctx.argv[0];
    const rest = parseArgs(ctx.argv.slice(1));
    const arg = rest.positional[0];
    const allowPlaintextPii = getStringFlag(rest, "allow-plaintext-pii");
    if (rest.flags.has("allow-plaintext-pii") && !allowPlaintextPii?.trim()) {
      ctx.out.err("");
      ctx.out.err("  --allow-plaintext-pii requires a non-empty reason");
      ctx.out.err("");
      return 1;
    }

    if (!isProjectSubcommand(sub)) {
      ctx.out.err("");
      ctx.out.err(
        "  Usage: kumiko project <list | status <name> | rebuild <name> | dead-letters [<projection> | replay <id>]>",
      );
      ctx.out.err("");
      return 1;
    }

    const loaded = await loadAppConfigWithDatabaseUrl(ctx);
    if (loaded === null) return 1;
    const { config, databaseUrl } = loaded;
    const { createRegistry } = await import("@cosmicdrift/kumiko-framework/engine");
    const { createDbConnection, tableExists } = await import("@cosmicdrift/kumiko-framework/db");
    const {
      listProjectionsWithState,
      getProjectionState,
      rebuildProjection,
      createProjectionStateTable,
    } = await import("@cosmicdrift/kumiko-framework/pipeline");

    const registry = createRegistry(config.features);
    const { runInSystemRowLevelSecurityScope } = await import(
      "@cosmicdrift/kumiko-framework/internal/row-level-security"
    );
    const { db, close } = createDbConnection({ url: databaseUrl });
    let wiring: Awaited<ReturnType<typeof wireKmsFromEnv>> | undefined;

    try {
      if (sub === "rebuild") {
        wiring = await wireKmsFromEnv({
          logPrefix: "[kumiko project rebuild]",
          log: (line) => ctx.out.log(line),
          features: config.features,
          allowPlaintextPii,
        });
        await createProjectionStateTable(db);
      }
      return await runInSystemRowLevelSecurityScope(
        "operator projection tool reads and rebuilds projections of every tenant",
        async () => {
          switch (sub) {
            case "list":
              return await listProjections(
                ctx,
                db,
                registry,
                listProjectionsWithState,
                await tableExists(db, PROJECTION_STATE_TABLE),
              );
            case "status":
              return await showProjectionStatus(
                ctx,
                db,
                arg,
                registry,
                getProjectionState,
                await tableExists(db, PROJECTION_STATE_TABLE),
              );
            case "rebuild":
              return await rebuildOne(ctx, db, arg, registry, rebuildProjection);
            case "dead-letters":
              return await deadLetters(ctx, db, registry, rest.positional, rest.flags.has("force"));
          }
        },
      );
    } catch (e) {
      ctx.out.err("");
      ctx.out.err(`  ✗ ${e instanceof Error ? e.message : String(e)}`);
      ctx.out.err("");
      return 1;
    } finally {
      await wiring?.close();
      await close();
    }
  },
};

async function listProjections(
  ctx: CliCommandContext,
  db: import("@cosmicdrift/kumiko-framework/db").DbConnection,
  registry: ReturnType<typeof import("@cosmicdrift/kumiko-framework/engine").createRegistry>,
  listProjectionsWithState: typeof import("@cosmicdrift/kumiko-framework/pipeline").listProjectionsWithState,
  stateTableExists: boolean,
): Promise<number> {
  if (!stateTableExists) {
    ctx.out.log("");
    ctx.out.log(
      "  No projection has been rebuilt yet: table kumiko_projections does not exist (the app creates it on boot).",
    );
    ctx.out.log("");
    return 0;
  }
  const entries = await listProjectionsWithState(db, registry);
  if (entries.length === 0) {
    ctx.out.log("");
    ctx.out.log("  No projections registered.");
    ctx.out.log("");
    return 0;
  }
  ctx.out.log("");
  ctx.out.log("  Registered projections:");
  ctx.out.log("");
  for (const e of entries) {
    const when = e.lastRebuildAt ? e.lastRebuildAt.toString() : "never";
    ctx.out.log(
      `    ${e.name.padEnd(40)} ${e.status.padEnd(15)} source=${e.sources.join(",")} last=${when}`,
    );
  }
  ctx.out.log("");
  return 0;
}

async function showProjectionStatus(
  ctx: CliCommandContext,
  db: import("@cosmicdrift/kumiko-framework/db").DbConnection,
  arg: string | undefined,
  registry: ReturnType<typeof import("@cosmicdrift/kumiko-framework/engine").createRegistry>,
  getProjectionState: typeof import("@cosmicdrift/kumiko-framework/pipeline").getProjectionState,
  stateTableExists: boolean,
): Promise<number> {
  if (!arg) {
    ctx.out.err("");
    ctx.out.err("  Usage: kumiko project status <projection-name>");
    ctx.out.err("");
    return 1;
  }
  const state = stateTableExists ? await getProjectionState(db, arg) : null;
  if (!state) {
    const registered = registry.getAllProjections().has(arg);
    if (!registered) {
      ctx.out.err("");
      ctx.out.err(`  Projection "${arg}" is not registered.`);
      ctx.out.err("");
      return 1;
    }
    ctx.out.log("");
    ctx.out.log(`  ${arg}: never-rebuilt`);
    ctx.out.log("");
    return 0;
  }
  ctx.out.log("");
  ctx.out.log(`  ${state.name}`);
  ctx.out.log(`    status:        ${state.status}`);
  ctx.out.log(`    last event id: ${state.lastProcessedEventId}`);
  ctx.out.log(`    last rebuild:  ${state.lastRebuildAt?.toString() ?? "never"}`);
  ctx.out.log(`    updated at:    ${state.updatedAt.toString()}`);
  if (state.lastError) {
    ctx.out.log(`    last error:    ${state.lastError}`);
  }
  ctx.out.log("");
  return 0;
}

async function rebuildOne(
  ctx: CliCommandContext,
  db: import("@cosmicdrift/kumiko-framework/db").DbConnection,
  arg: string | undefined,
  registry: ReturnType<typeof import("@cosmicdrift/kumiko-framework/engine").createRegistry>,
  rebuildProjection: typeof import("@cosmicdrift/kumiko-framework/pipeline").rebuildProjection,
): Promise<number> {
  if (!arg) {
    ctx.out.err("");
    ctx.out.err("  Usage: kumiko project rebuild <projection-name>");
    ctx.out.err("");
    return 1;
  }
  ctx.out.log("");
  ctx.out.log(`  Rebuilding ${arg} ...`);
  try {
    const result = await rebuildProjection(arg, { db, registry });
    ctx.out.log("");
    ctx.out.log(
      `  ✓ ${result.projection}: ${result.eventsProcessed} events, ${result.durationMs}ms`,
    );
    ctx.out.log("");
    return 0;
  } catch (e) {
    ctx.out.err("");
    ctx.out.err(`  ✗ Rebuild failed: ${e instanceof Error ? e.message : e}`);
    ctx.out.err("");
    return 1;
  }
}

async function deadLetters(
  ctx: CliCommandContext,
  db: import("@cosmicdrift/kumiko-framework/db").DbConnection,
  registry: ReturnType<typeof import("@cosmicdrift/kumiko-framework/engine").createRegistry>,
  positional: readonly string[],
  force: boolean,
): Promise<number> {
  const { listRebuildDeadLetters, replayRebuildDeadLetter } = await import(
    "@cosmicdrift/kumiko-framework/event-store"
  );
  if (positional[0] === "replay") {
    const idArg = positional[1];
    if (!idArg || !/^\d+$/.test(idArg)) {
      ctx.out.err("");
      ctx.out.err("  Usage: kumiko project dead-letters replay <id> [--force]");
      ctx.out.err("");
      return 1;
    }
    const result = await replayRebuildDeadLetter(db, registry, BigInt(idArg), { force });
    ctx.out.log("");
    if (!result.ok) {
      ctx.out.err(`  ✗ Replay of dead letter ${idArg} failed, entry kept: ${result.error}`);
      ctx.out.err("");
      return 1;
    }
    ctx.out.log(`  ✓ Dead letter ${idArg} replayed and removed`);
    ctx.out.log("");
    return 0;
  }
  const { tableExists } = await import("@cosmicdrift/kumiko-framework/db");
  ctx.out.log("");
  if (!(await tableExists(db, "public.kumiko_rebuild_dead_letters"))) {
    ctx.out.log("  No dead letters: no rebuild has run with skipApplyErrors yet.");
    ctx.out.log("");
    return 0;
  }
  const rows = await listRebuildDeadLetters(db, { projectionName: positional[0] });
  if (rows.length === 0) ctx.out.log("  No dead letters.");
  for (const row of rows) {
    ctx.out.log(
      `    ${String(row.id).padEnd(6)} ${row.projectionName} event=${row.eventId} ${row.eventType} aggregate=${row.aggregateId}`,
    );
    ctx.out.log(`           ${row.errorMessage}`);
  }
  ctx.out.log("");
  return 0;
}
