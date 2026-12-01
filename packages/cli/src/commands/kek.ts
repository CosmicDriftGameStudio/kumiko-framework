import type { KekSideSource } from "@cosmicdrift/kumiko-framework/crypto";
import type { CliCommand, CliCommandContext } from "./types";

const USAGE = `Subcommands:
  rewrap                    Move subject keys from the SOURCE_ KEK to the target KEK (dry run unless --apply)
  rewrap-blind-index-key    Re-encrypt the source blind-index key under the target KMS key`;

const SOURCE_ENV_PREFIX = "SOURCE_";

type KekEnv = Readonly<Record<string, string | undefined>>;

// Injectable so tests drive both KMS and plaintext sides without the network.
export type KekCommandDeps = {
  readonly env: KekEnv;
  readonly fetch?: typeof globalThis.fetch;
};

function fail(ctx: CliCommandContext, message: string): number {
  ctx.out.err("");
  ctx.out.err(`  ${message}`);
  ctx.out.err("");
  return 1;
}

// Resolution errors name env vars and key ids, never key material; the CLI
// still prints only the message, not the cause chain or a stack.
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

async function sides(deps: KekCommandDeps): Promise<{
  readonly source: KekSideSource;
  readonly target: KekSideSource;
}> {
  const { sideEnvFrom } = await import("@cosmicdrift/kumiko-framework/crypto");
  const fetchOption = deps.fetch ? { fetch: deps.fetch } : {};
  return {
    source: { env: sideEnvFrom(deps.env, SOURCE_ENV_PREFIX), ...fetchOption },
    target: { env: sideEnvFrom(deps.env, ""), ...fetchOption },
  };
}

export async function runKekRewrap(ctx: CliCommandContext, deps: KekCommandDeps): Promise<number> {
  const databaseUrl = deps.env["SUBJECT_KEYS_DATABASE_URL"];
  if (!databaseUrl) return fail(ctx, "SUBJECT_KEYS_DATABASE_URL is required.");
  const apply = ctx.argv.includes("--apply");
  try {
    const { printableRewrapReason, rewrapSubjectKeys } = await import(
      "@cosmicdrift/kumiko-framework/crypto"
    );
    const { source, target } = await sides(deps);
    const result = await rewrapSubjectKeys({
      databaseUrl,
      fromSource: source,
      toSource: target,
      dryRun: !apply,
    });
    ctx.out.log("");
    ctx.out.log(
      apply ? "  Rewrapped subject keys." : "  Dry run, nothing written (--apply writes).",
    );
    ctx.out.log(`  scanned:        ${result.scanned}`);
    ctx.out.log(`  rewrapped:      ${result.rewrapped}`);
    ctx.out.log(`  skipped erased: ${result.skippedErased}`);
    ctx.out.log(`  skipped concurrent: ${result.skippedConcurrent}`);
    ctx.out.log(`  failures:       ${result.failures.length}`);
    const reasonCounts = new Map<string, number>();
    for (const failure of result.failures) {
      const reason = printableRewrapReason(failure.reason);
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
    for (const [reason, count] of reasonCounts) ctx.out.log(`    ${reason}: ${count}`);
    ctx.out.log("");
    return result.failures.length === 0 ? 0 : 1;
  } catch (error) {
    return fail(ctx, `kek rewrap failed: ${errorMessage(error)}`);
  }
}

export async function runKekRewrapBlindIndexKey(
  ctx: CliCommandContext,
  deps: KekCommandDeps,
): Promise<number> {
  try {
    const { rewrapBlindIndexKey } = await import("@cosmicdrift/kumiko-framework/crypto");
    const { source, target } = await sides(deps);
    ctx.out.log(await rewrapBlindIndexKey({ source, target }));
    return 0;
  } catch (error) {
    return fail(ctx, `kek rewrap-blind-index-key failed: ${errorMessage(error)}`);
  }
}

export const kekCommand: CliCommand = {
  id: "kek",
  description: "Subject-key KEK operations across two KEK sources (rewrap, rewrap-blind-index-key)",
  help: `${USAGE}

Target side: the standard env names (PLATFORM_KEK or PLATFORM_KEK_CIPHERTEXT with
PLATFORM_KEK_KMS_KEY_ID / PLATFORM_KEK_KMS_TOKEN, PLATFORM_KEK_VERSION).
Source side: the same names with the ${SOURCE_ENV_PREFIX} prefix. Source and target versions must differ.
Only counts and grouped failure reasons, never subject ids or key material (rewrap), or the new ciphertext (rewrap-blind-index-key) are printed.`,
  run: async (ctx) => {
    const deps: KekCommandDeps = { env: process.env };
    const [sub, ...rest] = ctx.argv;
    if (sub === "rewrap") return await runKekRewrap({ ...ctx, argv: rest }, deps);
    if (sub === "rewrap-blind-index-key") {
      return await runKekRewrapBlindIndexKey({ ...ctx, argv: rest }, deps);
    }
    ctx.out.err("");
    ctx.out.err("  Usage: kumiko kek <subcommand>");
    ctx.out.err(USAGE);
    ctx.out.err("");
    return 1;
  },
};
