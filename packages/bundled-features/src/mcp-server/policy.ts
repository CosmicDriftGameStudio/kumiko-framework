import { patAllows } from "@cosmicdrift/kumiko-framework/api";
import type { ToolDispatchDescriptor } from "../agent-tools/index.ts";

/** What may leave over MCP at all, before any token scope applies: server tools only (no
 *  navigate/ask_user); the generated entity tools (get, list, search, find by) at `low` risk unless
 *  `generatedTools` is off; an app's own query handler and a proposal write only when the app
 *  allowlisted its QN. */
export function isMcpExposable(
  descriptor: ToolDispatchDescriptor,
  allowlist: ReadonlySet<string>,
  generatedTools = true,
): boolean {
  switch (descriptor.kind) {
    case "client":
      return false;
    case "search":
    case "findBy":
      return generatedTools && descriptor.risk === "low";
    case "server":
      if (descriptor.op === "query") {
        if (descriptor.risk !== "low") return false;
        return (
          (generatedTools && (descriptor.list !== undefined || descriptor.detail === true)) ||
          allowlist.has(descriptor.qn)
        );
      }
      return descriptor.effect === "proposal" && allowlist.has(descriptor.qn);
  }
}

/** The handler QNs a tool runs; a write also re-reads through its detail handler, so the token
 *  needs that scope too or the result would be a half answer. */
export function qnsOfTool(descriptor: ToolDispatchDescriptor): readonly string[] {
  if (descriptor.kind !== "server") {
    return descriptor.kind === "client" ? [] : [descriptor.qn];
  }
  return descriptor.op === "write" && descriptor.detailQn !== undefined
    ? [descriptor.qn, descriptor.detailQn]
    : [descriptor.qn];
}

export function isInTokenScope(
  descriptor: ToolDispatchDescriptor,
  allowedQns: readonly string[],
): boolean {
  const qns = qnsOfTool(descriptor);
  return qns.length > 0 && qns.every((qn) => patAllows(allowedQns, qn));
}
