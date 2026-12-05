import type { NativeAppUser } from "@cosmicdrift/kumiko-renderer/native";

export type Session = { readonly token: string; readonly user: NativeAppUser };

type Listener = () => void;

// The token lives in memory only; a real app keeps it in the platform's secure storage.
let current: Session | undefined;
const listeners = new Set<Listener>();

export const getSession = (): Session | undefined => current;

export function setSession(next: Session | undefined): void {
  current = next;
  for (const listener of listeners) listener();
}

export function subscribeSession(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
