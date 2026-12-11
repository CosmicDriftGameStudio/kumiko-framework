import { useOnKeyChange } from "@cosmicdrift/kumiko-renderer";
import { useRef, useState, useSyncExternalStore } from "react";
import { parseHandbookHref } from "./handbook-links.ts";

function scrollToAnchor(anchor: string): void {
  document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentHash(): string {
  return window.location.hash;
}

// Handbook links in the rendered HTML are plain `#handbook:<id>[/<anchor>]` hrefs, so the
// browser only changes the hash; this turns that into a page switch plus a scroll, then clears
// the hash so the same link works again.
export function useHandbookHashLinks(options: {
  readonly currentGuideId: string;
  readonly loadedGuideId: string | undefined;
  readonly openGuide: (id: string) => void;
}): void {
  const { currentGuideId, loadedGuideId, openGuide } = options;
  const hash = useSyncExternalStore(subscribeToHash, currentHash, () => "");
  const pendingAnchor = useRef<string | undefined>(undefined);
  const [switches, setSwitches] = useState(0);

  useOnKeyChange(hash, () => {
    const target = parseHandbookHref(hash);
    if (target === undefined) return;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    // replaceState raises no hashchange; without it the store keeps the old hash and the same link does nothing the second time.
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    if (target.pageId === currentGuideId) {
      if (target.anchor !== undefined) scrollToAnchor(target.anchor);
      return;
    }
    pendingAnchor.current = target.anchor;
    setSwitches((count) => count + 1);
    openGuide(target.pageId);
  });

  useOnKeyChange(loadedGuideId === currentGuideId ? `${currentGuideId}#${switches}` : null, () => {
    if (pendingAnchor.current === undefined) return;
    scrollToAnchor(pendingAnchor.current);
    pendingAnchor.current = undefined;
  });
}
