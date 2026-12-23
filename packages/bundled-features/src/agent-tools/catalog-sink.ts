import type { ToolDefinition, ToolDispatchDescriptor } from "./types.ts";

export function objectSchema(
  properties: Readonly<Record<string, unknown>>,
  required: readonly string[] = [],
): Readonly<Record<string, unknown>> {
  return { type: "object", properties, required, additionalProperties: false };
}

export type CatalogSink = {
  readonly tools: ToolDefinition[];
  readonly dispatchTable: Map<string, ToolDispatchDescriptor>;
  readonly usedNames: Set<string>;
  readonly strictNames: boolean;
  readonly includeChangedSince: boolean;
  readonly excludePii: boolean;
};

export function claimDispatchName(
  sink: CatalogSink,
  name: string,
  descriptor: ToolDispatchDescriptor,
): boolean {
  if (sink.usedNames.has(name)) {
    if (sink.strictNames) {
      const qn = "qn" in descriptor ? ` (${descriptor.qn})` : "";
      throw new Error(
        `tool name "${name}" is claimed twice${qn}; rename one of the handlers or entities, tool names are a contract`,
      );
    }
    return false;
  }
  sink.dispatchTable.set(name, descriptor);
  sink.usedNames.add(name);
  return true;
}

export function addTool(
  sink: CatalogSink,
  tool: ToolDefinition,
  descriptor: ToolDispatchDescriptor,
): void {
  if (claimDispatchName(sink, tool.name, descriptor)) sink.tools.push(tool);
}
