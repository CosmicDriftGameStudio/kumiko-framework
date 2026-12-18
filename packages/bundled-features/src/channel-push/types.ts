import type { PushDevicePlatform } from "./constants.ts";

export type PushMessage = {
  readonly token: string;
  readonly title: string;
  readonly body: string | undefined;
  readonly data: Readonly<Record<string, unknown>> | undefined;
  readonly notificationType?: string;
  readonly platform?: PushDevicePlatform;
  // Set from a catalog entry: true rings, false stays silent, unset leaves it to `presentation`.
  readonly sound?: boolean;
  readonly timeToLiveSeconds?: number;
  // A newer message with the same key replaces the older one on the lock screen.
  readonly collapseKey?: string;
};

export type PushPresentation = {
  readonly sound?: "default";
  readonly priority?: "default" | "normal" | "high";
  readonly channelId?: string;
  readonly interruptionLevel?: "active" | "passive" | "time-sensitive";
};

export const DEVICE_NOT_REGISTERED_CODE = "DeviceNotRegistered";

export type PushTransport = {
  send(message: PushMessage): Promise<void>;
};

// The send cannot succeed by trying again; the message is only the error code, never provider text.
export class PushPermanentError extends Error {
  override readonly name = "PushPermanentError";
}

export function isPushPermanentError(err: unknown): err is PushPermanentError {
  return err instanceof PushPermanentError;
}

export function createInMemoryPushTransport(): PushTransport & {
  readonly sent: PushMessage[];
} {
  const sent: PushMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push(message);
    },
  };
}
