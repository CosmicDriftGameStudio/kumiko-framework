// How boot checks identify a handler.

import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";

export type HandlerRef = {
  readonly featureName: string;
  readonly kind: "write" | "query" | "stream";
  readonly handlerName: string;
};

/** How a boot error names a handler: `query handler "billing:query:invoice:list"`. */
export function handlerPlace({ featureName, kind, handlerName }: HandlerRef): string {
  return `${kind} handler "${featureName}:${kind}:${handlerName}"`;
}

export function allowsAnonymous(access: AccessRule): boolean {
  return "roles" in access && access.roles.includes("anonymous");
}
