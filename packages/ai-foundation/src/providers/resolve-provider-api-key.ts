// Key-source observation: the metering chokepoint (buildForConnection) runs the resolver and
// plugin.build inside a scope and learns from HERE which key was resolved, so a plugin can
// neither forget nor misreport that it used the platform key.
// Kept out of providers/index.ts: that barrel is the client-reachable provider surface.

import { AsyncLocalStorage } from "node:async_hooks";

export type ProviderApiKeySource = "tenant" | "system";

const keySourceScope = new AsyncLocalStorage<Set<ProviderApiKeySource>>();

export async function observeProviderKeySources<T>(
  fn: () => Promise<T>,
): Promise<{ readonly result: T; readonly sources: ReadonlySet<ProviderApiKeySource> }> {
  const sources = new Set<ProviderApiKeySource>();
  const result = await keySourceScope.run(sources, fn);
  return { result, sources };
}

export function recordKeySource(source: ProviderApiKeySource): void {
  keySourceScope.getStore()?.add(source);
}
