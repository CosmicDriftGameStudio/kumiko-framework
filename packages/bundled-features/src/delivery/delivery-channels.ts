import type { Registry } from "@cosmicdrift/kumiko-framework/engine";
import { collectExtensionOptions } from "../shared/index.ts";
import { DELIVERY_CHANNEL_EXTENSION } from "./constants.ts";
import { IN_APP_CHANNEL_NAME } from "./notification-catalog.ts";
import { type DeliveryChannel, isDeliveryChannelPlugin } from "./types.ts";

// Build channel list from registry extension usages
export function collectChannels(registry: Registry): DeliveryChannel[] {
  return collectExtensionOptions(registry, DELIVERY_CHANNEL_EXTENSION, isDeliveryChannelPlugin);
}

export function appHasChannel(registry: Registry, channelName: string): boolean {
  return collectChannels(registry).some((channel) => channel.name === channelName);
}

export function appHasInbox(registry: Registry): boolean {
  return appHasChannel(registry, IN_APP_CHANNEL_NAME);
}
