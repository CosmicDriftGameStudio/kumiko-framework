import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { allRolesOf, buildFullMcpCatalog, buildMcpManifest, restrictToMcp } from "./catalog.ts";
import { qnsOfTool } from "./policy.ts";

export const MCP_TOOLS_SNAPSHOT_PATH = "kumiko/mcp-tools.json";

export type McpToolSnapshotEntry = {
  readonly name: string;
  readonly qn: string;
  readonly required: readonly string[];
};

export type McpToolSnapshot = {
  readonly version: 1;
  readonly tools: readonly McpToolSnapshotEntry[];
};

const byName = (a: { readonly name: string }, b: { readonly name: string }): number =>
  compareByCodepoint(a.name, b.name);

function requiredOf(schema: Readonly<Record<string, unknown>>): readonly string[] {
  const required = schema["required"];
  return Array.isArray(required)
    ? required
        .filter((entry): entry is string => typeof entry === "string")
        .sort(compareByCodepoint)
    : [];
}

/** The names a client can ever see: exposable tools of the union of all roles. Token scopes only
 *  narrow this, never rename. */
export function buildMcpToolSnapshot(
  registry: Registry,
  options: {
    readonly writeAllowlist: ReadonlySet<string>;
    readonly queryAllowlist?: ReadonlySet<string>;
    readonly generatedTools?: boolean;
  },
): McpToolSnapshot {
  const manifest = buildMcpManifest(registry, allRolesOf(registry), "en");
  const restricted = restrictToMcp(
    registry,
    buildFullMcpCatalog(registry, manifest),
    new Set([...options.writeAllowlist, ...(options.queryAllowlist ?? [])]),
    undefined,
    options.generatedTools,
  );
  const tools = restricted.tools
    .map((tool) => {
      const descriptor = restricted.dispatchTable.get(tool.name);
      return {
        name: tool.name,
        qn: descriptor === undefined ? "" : (qnsOfTool(descriptor)[0] ?? ""),
        required: requiredOf(tool.inputSchema),
      };
    })
    .sort(byName);
  return { version: 1, tools };
}

export function serializeMcpToolSnapshot(snapshot: McpToolSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

/** Red when a committed name is gone or renamed (same name, other handler), or
 *  gained a required field. New tools are fine; `--write` records them. */
export function compareMcpToolSnapshot(
  committed: McpToolSnapshot,
  current: McpToolSnapshot,
): readonly string[] {
  const problems: string[] = [];
  const currentByName = new Map(current.tools.map((tool) => [tool.name, tool]));
  for (const before of committed.tools) {
    const after = currentByName.get(before.name);
    if (after === undefined) {
      problems.push(
        `tool "${before.name}" (${before.qn}) disappeared or was renamed; clients call it by this name. Restore the name, or accept the break with \`kumiko agent lint --write\``,
      );
      continue;
    }
    if (after.qn !== before.qn) {
      problems.push(`tool "${before.name}" now runs ${after.qn}, it ran ${before.qn}`);
    }
    const added = after.required.filter((field) => !before.required.includes(field));
    if (added.length > 0) {
      problems.push(`tool "${before.name}" gained required field(s): ${added.join(", ")}`);
    }
  }
  return problems;
}
