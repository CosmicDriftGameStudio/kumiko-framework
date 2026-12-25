import { useCallback, useRef, useSyncExternalStore } from "react";
import type { TemplateImportRequest } from "./template-import-request.ts";

export type AskRequest = { readonly prompt: string; readonly send: boolean };

/** What client actions ask the mounted assistant layer to do. */
export type AgentRequest =
  | ({ readonly kind: "template-import" } & TemplateImportRequest)
  | ({ readonly kind: "ask" } & AskRequest);

type RequestListener = (request: AgentRequest) => void;

const listeners = new Set<RequestListener>();
let pendingRequest: AgentRequest | null = null;

/** A request made while no panel is mounted waits for the first listener. A waiting question is never
 *  sent: the listener runs during the mount commit, before the screen context and the stored
 *  conversation are registered, so it lands in the composer. */
export function publishAgentRequest(request: AgentRequest): void {
  if (listeners.size === 0) {
    pendingRequest = request.kind === "ask" ? { ...request, send: false } : request;
    return;
  }
  for (const listener of listeners) listener(request);
}

function subscribeToAgentRequests(listener: RequestListener): () => void {
  listeners.add(listener);
  if (pendingRequest !== null) {
    const waiting = pendingRequest;
    pendingRequest = null;
    listener(waiting);
  }
  return () => {
    listeners.delete(listener);
  };
}

/** Calls `onRequest` outside render for each request; the subscription is the external store, so no effect is needed. */
export function useAgentRequests(onRequest: RequestListener): void {
  const latest = useRef(onRequest);
  latest.current = onRequest;
  const subscribe = useCallback(
    () => subscribeToAgentRequests((request) => latest.current(request)),
    [],
  );
  useSyncExternalStore(subscribe, getNoSnapshot, getNoSnapshot);
}

function getNoSnapshot(): null {
  return null;
}

/** Keeps what the user already typed: the request text goes below it. */
export function withPrefill(current: string, prefill: string): string {
  return current.trim().length === 0 ? prefill : `${current}\n\n${prefill}`;
}
