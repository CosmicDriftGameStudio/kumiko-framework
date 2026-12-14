import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildMcpToolSnapshot,
  compareMcpToolSnapshot,
  createMcpServerFeature,
  MCP_SERVER_FEATURE_NAME,
  MCP_TOOLS_SNAPSHOT_PATH,
  type McpToolSnapshot,
  mcpServerOptionsOf,
} from "@cosmicdrift/kumiko-bundled-features/mcp-server";
import { allAppFeatures } from "@cosmicdrift/kumiko-framework/config";
import { createRegistry } from "@cosmicdrift/kumiko-framework/engine";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime";
import config from "../../kumiko.config";

describe("MCP server in the api-docs app", () => {
  test("the config mounts the feature and boots", () => {
    const features = allAppFeatures(config);
    expect(features.some((feature) => feature.name === "mcp-server")).toBe(true);
    expect(createMcpServerFeature().name).toBe("mcp-server");
  });

  test("ticket reads become tools, the high-risk purge does not", () => {
    const registry = createRegistry(
      composeFeatures(allAppFeatures(config), { includeBundled: true }),
    );
    const names = buildMcpToolSnapshot(registry, { writeAllowlist: new Set() }).tools.map(
      (tool) => tool.name,
    );
    expect(names.some((name) => name.includes("ticket"))).toBe(true);
    expect(names.some((name) => name.includes("purge"))).toBe(false);
  });

  test("the checked-in tool list kumiko/mcp-tools.json matches the app, so `kumiko agent lint` stays green", () => {
    const features = allAppFeatures(config);
    const registry = createRegistry(composeFeatures(features, { includeBundled: true }));
    const feature = features.find((candidate) => candidate.name === MCP_SERVER_FEATURE_NAME);
    const options = feature === undefined ? undefined : mcpServerOptionsOf(feature);
    const current = buildMcpToolSnapshot(registry, {
      writeAllowlist: new Set(options?.writeAllowlist ?? []),
      queryAllowlist: new Set(options?.queryAllowlist ?? []),
    });
    const committed = JSON.parse(
      readFileSync(join(import.meta.dir, "../..", MCP_TOOLS_SNAPSHOT_PATH), "utf8"),
    ) as McpToolSnapshot;
    expect(compareMcpToolSnapshot(committed, current)).toEqual([]);
  });
});
