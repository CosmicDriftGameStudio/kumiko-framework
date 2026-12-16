import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { allAppFeatures } from "@cosmicdrift/kumiko-framework/config";
import { findAppConfigPath, loadAppConfig } from "./load-app-config";
import { warnUndeclaredNativeScreens } from "./native-screen-gaps";
import type { CliCommand } from "./types";

const LINT_SUBCOMMAND = "lint";
const WRITE_FLAG = "--write";

type McpSnapshotModule = typeof import("@cosmicdrift/kumiko-bundled-features/mcp-server");

// The MCP tool names are a contract with external clients; this is the part of `agent lint`
// that makes a rename red. Returns problems (empty = fine) and writes the file on --write.
async function checkMcpToolSnapshot(
  ctx: Parameters<CliCommand["run"]>[0],
  config: NonNullable<Awaited<ReturnType<typeof loadAppConfig>>>,
  write: boolean,
): Promise<readonly string[]> {
  const features = allAppFeatures(config);
  const mcp: McpSnapshotModule = await import("@cosmicdrift/kumiko-bundled-features/mcp-server");
  const feature = features.find((candidate) => candidate.name === mcp.MCP_SERVER_FEATURE_NAME);
  if (feature === undefined) return [];
  const { createRegistry } = await import("@cosmicdrift/kumiko-framework/engine");
  const { composeFeatures } = await import("@cosmicdrift/kumiko-server-runtime");
  const registry = createRegistry(
    composeFeatures(features, { includeBundled: config.includeBundled === true }),
  );
  const options = mcp.mcpServerOptionsOf(feature);
  const current = mcp.buildMcpToolSnapshot(registry, {
    writeAllowlist: new Set(options?.writeAllowlist ?? []),
    queryAllowlist: new Set(options?.queryAllowlist ?? []),
    ...(options?.generatedTools !== undefined && { generatedTools: options.generatedTools }),
  });
  const path = join(ctx.cwd, mcp.MCP_TOOLS_SNAPSHOT_PATH);
  if (write) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, mcp.serializeMcpToolSnapshot(current));
    ctx.out.log(`  Wrote ${mcp.MCP_TOOLS_SNAPSHOT_PATH} (${current.tools.length} MCP tools).`);
    return [];
  }
  if (!existsSync(path)) {
    return [
      `${mcp.MCP_TOOLS_SNAPSHOT_PATH} is missing; run \`kumiko agent lint --write\` and commit it`,
    ];
  }
  let committed: unknown;
  try {
    committed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return [`${mcp.MCP_TOOLS_SNAPSHOT_PATH} is not valid JSON`];
  }
  if (!isSnapshot(committed)) return [`${mcp.MCP_TOOLS_SNAPSHOT_PATH} is not a version 1 snapshot`];
  return mcp.compareMcpToolSnapshot(committed, current);
}

function isSnapshot(
  value: unknown,
): value is import("@cosmicdrift/kumiko-bundled-features/mcp-server").McpToolSnapshot {
  return (
    typeof value === "object" &&
    value !== null &&
    "version" in value &&
    value.version === 1 &&
    "tools" in value &&
    Array.isArray(value.tools)
  );
}

function logGaps(
  out: Parameters<CliCommand["run"]>[0]["out"],
  noun: string,
  lines: readonly string[],
  suffix = " found:",
): void {
  if (lines.length === 0) return;
  out.log("");
  out.log(`  ${lines.length} ${noun}${lines.length === 1 ? "" : "s"}${suffix}`);
  if (suffix !== ":") out.log("");
  for (const line of lines) out.log(`    ${line}`);
}

export const agentCommand: CliCommand = {
  id: "agent",
  description: "AI-agent tooling (lint)",
  help: "Reads kumiko.config.ts in cwd and reports handler definitions the AI\nagent can't describe (exposed to the agent without a usable description) or whose\ntitle or field labels lack translations; either fails the command.\n\nWhen the mcp-server feature is mounted it also checks kumiko/mcp-tools.json, the committed list of\nMCP tool names (a name clients call must not vanish or gain a required field).\n\nSubcommands:\n  lint                  Report AI-agent-doc gaps and MCP tool-name changes\n  lint --write          Also rewrite kumiko/mcp-tools.json from the current config\n",
  run: async (ctx) => {
    const sub = ctx.argv[0];
    if (sub !== LINT_SUBCOMMAND) {
      ctx.out.err("");
      ctx.out.err(`  Usage: kumiko agent <${LINT_SUBCOMMAND}>`);
      ctx.out.err("");
      return 1;
    }

    const configPath = await findAppConfigPath(ctx);
    if (configPath === null) return 1;
    const config = await loadAppConfig(ctx, configPath);
    if (config === null) return 1;
    const { findAgentDocGaps, findHandlerTranslationGaps, formatAgentDocGap } = await import(
      "@cosmicdrift/kumiko-bundled-features/agent-tools"
    );

    const features = allAppFeatures(config);
    warnUndeclaredNativeScreens(features, ctx.out);
    const mcpProblems = await checkMcpToolSnapshot(ctx, config, ctx.argv.includes(WRITE_FLAG));
    logGaps(ctx.out, "MCP tool-name problem", mcpProblems, ":");
    const gaps = findAgentDocGaps(features);
    const translationGaps = findHandlerTranslationGaps(features);

    if (gaps.length === 0 && translationGaps.length === 0 && mcpProblems.length === 0) {
      ctx.out.log("");
      ctx.out.log("  ✓ No AI-agent doc gaps found.");
      ctx.out.log("");
      return 0;
    }

    logGaps(ctx.out, "AI-agent doc gap", gaps.map(formatAgentDocGap));
    logGaps(ctx.out, "handler translation gap", translationGaps.map(formatAgentDocGap));
    ctx.out.log("");
    return gaps.length === 0 && translationGaps.length === 0 && mcpProblems.length === 0 ? 0 : 1;
  },
};
