import type { PushMessage, PushPresentation } from "./types.ts";

export function presentationOf(
  message: PushMessage,
  presentation: ((message: PushMessage) => PushPresentation) | undefined,
): PushPresentation {
  const custom = presentation?.(message) ?? {};
  if (message.sound === undefined) return custom;
  if (message.sound) {
    return { ...custom, sound: "default", interruptionLevel: "time-sensitive", priority: "high" };
  }
  return {
    ...(custom.priority !== undefined && { priority: custom.priority }),
    ...(custom.channelId !== undefined && { channelId: custom.channelId }),
  };
}
