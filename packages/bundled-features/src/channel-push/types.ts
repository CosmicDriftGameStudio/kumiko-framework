export type PushMessage = {
  readonly token: string;
  readonly title: string;
  readonly body: string | undefined;
  readonly data: Readonly<Record<string, unknown>> | undefined;
};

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
