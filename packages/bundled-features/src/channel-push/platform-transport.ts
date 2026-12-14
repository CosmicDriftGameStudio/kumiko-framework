import { PushPermanentError, type PushTransport } from "./types.ts";

export const PUSH_PLATFORM_MISSING_CODE = "PushPlatformMissing";

export function createPlatformPushTransport(options: {
  readonly ios: PushTransport;
  readonly android: PushTransport;
}): PushTransport {
  return {
    async send(message) {
      if (message.platform === "ios") return options.ios.send(message);
      if (message.platform === "android") return options.android.send(message);
      throw new PushPermanentError(PUSH_PLATFORM_MISSING_CODE);
    },
  };
}
