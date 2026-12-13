import type { ToolCatalog, ToolDefinition, ToolDispatchDescriptor } from "./types.ts";

/** Cuts tools and dispatch table together: a tool the predicate refuses is neither listed nor
 *  callable by name, so a hidden tool answers `unknown_tool` like one that never existed.
 *  Names are not recomputed; they stay what `buildToolCatalog` made of the full catalog. */
export function restrictCatalog(
  catalog: ToolCatalog,
  predicate: (tool: ToolDefinition, descriptor: ToolDispatchDescriptor) => boolean,
): ToolCatalog {
  const dispatchTable = new Map<string, ToolDispatchDescriptor>();
  const tools: ToolDefinition[] = [];
  for (const tool of catalog.tools) {
    const descriptor = catalog.dispatchTable.get(tool.name);
    if (descriptor === undefined || !predicate(tool, descriptor)) continue;
    tools.push(tool);
    dispatchTable.set(tool.name, descriptor);
  }
  return { tools, dispatchTable };
}
