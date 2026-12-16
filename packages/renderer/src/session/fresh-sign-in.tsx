import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";
import {
  type BatchResult,
  type Dispatcher,
  type DispatcherError,
  generateRequestId,
  type WriteResult,
} from "../headless/index.ts";

// Mirrors FrameworkReasons.freshSignInRequired of the server; the client only sees it in error.details.reason.
export const FRESH_SIGN_IN_REQUIRED_REASON = "fresh_sign_in_required";

export function isFreshSignInRequiredError(error: DispatcherError): boolean {
  return error.details?.["reason"] === FRESH_SIGN_IN_REQUIRED_REASON;
}

// Resolves true once the person signed in again, false when they declined or nothing can ask them.
// `signInMethod` is the way the person last signed in with, when the server knows it.
export type FreshSignInHandler = (signInMethod: string | undefined) => Promise<boolean>;

export type FreshSignInChannel = {
  register(handler: FreshSignInHandler): () => void;
  request(signInMethod?: string): Promise<boolean>;
};

export function createFreshSignInChannel(): FreshSignInChannel {
  let handler: FreshSignInHandler | undefined;
  // Writes refused at the same time wait for one shared confirmation instead of stacking windows.
  let inFlight: Promise<boolean> | undefined;
  return {
    register(next) {
      handler = next;
      return () => {
        if (handler === next) handler = undefined;
      };
    },
    request(signInMethod) {
      if (inFlight !== undefined) return inFlight;
      if (handler === undefined) return Promise.resolve(false);
      const pending = handler(signInMethod)
        .catch(() => false)
        .finally(() => {
          inFlight = undefined;
        });
      inFlight = pending;
      return pending;
    },
  };
}

type ResultWithError = { readonly isSuccess: boolean; readonly error?: DispatcherError };

function wasRefusedForFreshSignIn(result: ResultWithError): boolean {
  return (
    !result.isSuccess && result.error !== undefined && isFreshSignInRequiredError(result.error)
  );
}

export function withFreshSignInRetry(
  dispatcher: Dispatcher,
  channel: FreshSignInChannel,
): Dispatcher {
  // The server caches a refused write under its requestId, so repeating the old id would replay the refusal.
  async function retryOnce<TResult extends ResultWithError>(
    first: TResult,
    again: (requestId: string) => Promise<TResult>,
  ): Promise<TResult> {
    if (!wasRefusedForFreshSignIn(first)) return first;
    const signInMethod = first.error?.details?.["signInMethod"];
    if (!(await channel.request(typeof signInMethod === "string" ? signInMethod : undefined))) {
      return first;
    }
    return again(generateRequestId());
  }

  const { queryBatch } = dispatcher;
  const batchQueries: Pick<Dispatcher, "queryBatch"> =
    queryBatch === undefined
      ? {}
      : { queryBatch: (queries, opts) => queryBatch.call(dispatcher, queries, opts) };

  return {
    ...batchQueries,
    query: (type, payload, opts) => dispatcher.query(type, payload, opts),
    stream: (type, payload, opts) => dispatcher.stream(type, payload, opts),
    statusStore: dispatcher.statusStore,
    async write<TData = unknown>(
      type: string,
      payload: unknown,
      opts?: Parameters<Dispatcher["write"]>[2],
    ): Promise<WriteResult<TData>> {
      const first = await dispatcher.write<TData>(type, payload, opts);
      return retryOnce(first, (requestId) =>
        dispatcher.write<TData>(type, payload, { ...opts, requestId }),
      );
    },
    async batch(commands, opts): Promise<BatchResult> {
      const first = await dispatcher.batch(commands, opts);
      return retryOnce(first, (requestId) => dispatcher.batch(commands, { ...opts, requestId }));
    },
    pendingWrites: () => dispatcher.pendingWrites(),
    pendingFiles: () => dispatcher.pendingFiles(),
  };
}

const FreshSignInChannelContext = createContext<FreshSignInChannel | undefined>(undefined);

export function FreshSignInChannelProvider({
  channel,
  children,
}: {
  readonly channel: FreshSignInChannel;
  readonly children: ReactNode;
}): ReactNode {
  return <FreshSignInChannelContext value={channel}>{children}</FreshSignInChannelContext>;
}

export function useFreshSignInChannel(): FreshSignInChannel | undefined {
  return useContext(FreshSignInChannelContext);
}

// Registers for as long as the caller is mounted; the latest handler is used without re-registering.
export function useFreshSignInHandler(handler: FreshSignInHandler): void {
  const channel = useFreshSignInChannel();
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => channel?.register((signInMethod) => latest.current(signInMethod)), [channel]);
}
