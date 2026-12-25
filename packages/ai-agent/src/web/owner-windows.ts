/** The windows a key listener must watch: the main one plus the one the element lives in (a Document Picture-in-Picture window has its own event stream). */
export function windowsOf(element: Element | null): readonly Window[] {
  const owner = element?.ownerDocument.defaultView ?? null;
  return owner !== null && owner !== window ? [window, owner] : [window];
}

/** Adds `handler` to every window and returns one cleanup that removes it again. */
export function listenOnWindows<K extends keyof WindowEventMap>(
  windows: readonly Window[],
  type: K,
  handler: (event: WindowEventMap[K]) => void,
  capture = false,
): () => void {
  for (const target of windows) target.addEventListener(type, handler, capture);
  return () => {
    for (const target of windows) target.removeEventListener(type, handler, capture);
  };
}
