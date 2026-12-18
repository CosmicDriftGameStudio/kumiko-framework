import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { DELIVERY_KILL_SWITCH_EXTENSION_KEY } from "./constants.ts";

export type KillSwitchResolver = (tenantId: TenantId, channelName: string) => Promise<boolean>;

// One resolver call per tenant and channel within a notify run, however many recipients it has.
export function killSwitchVerdictOf(
  isChannelKilled: KillSwitchResolver | undefined,
  verdicts: Map<string, Promise<boolean>>,
  tenantId: TenantId,
  channelName: string,
): Promise<boolean> {
  if (!isChannelKilled) return Promise.resolve(false);
  const key = `${tenantId}|${channelName}`;
  let verdict = verdicts.get(key);
  if (verdict === undefined) {
    verdict = isChannelKilled(tenantId, channelName);
    verdicts.set(key, verdict);
  }
  return verdict;
}

function isKillSwitchResolver(value: unknown): value is KillSwitchResolver {
  return typeof value === "function";
}

/** Whether the operator's emergency stop holds back `channelName` for the tenant. Everything that sends
 *  outside the delivery service asks it; without a resolver in the context nothing is stopped. */
export async function isDeliveryChannelStopped(
  extensions: Readonly<Record<string, unknown>>,
  tenantId: TenantId,
  channelName: string,
): Promise<boolean> {
  const resolver = extensions[DELIVERY_KILL_SWITCH_EXTENSION_KEY];
  return isKillSwitchResolver(resolver) ? resolver(tenantId, channelName) : false;
}
