import { describe, expect, test } from "bun:test";
import {
  buildMcpToolSnapshot,
  createMcpServerFeature,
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
});
