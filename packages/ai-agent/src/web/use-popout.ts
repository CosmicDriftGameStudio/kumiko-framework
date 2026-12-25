import { useCallback, useEffect, useRef, useState } from "react";
import {
  copyDocumentAppearance,
  type DocumentPipRequest,
  documentPipApiOf,
} from "./document-pip.ts";

const FALLBACK_SIZE: DocumentPipRequest = { width: 420, height: 640 };

export type Popout = {
  readonly available: boolean;
  /** The Picture-in-Picture window while popped out; never persisted. */
  readonly pipWindow: Window | null;
  readonly open: (size?: DocumentPipRequest) => void;
  readonly close: () => void;
};

export function usePopout(disabled: boolean): Popout {
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const pipRef = useRef<Window | null>(null);
  const available = !disabled && documentPipApiOf(window) !== null;

  const open = useCallback((size = FALLBACK_SIZE) => {
    const api = documentPipApiOf(window);
    // skip: no Document PiP support or already popped out
    if (api === null || pipRef.current !== null) return;
    void api
      .requestWindow(size)
      .then((opened) => {
        copyDocumentAppearance(document, opened.document);
        opened.addEventListener("pagehide", () => {
          pipRef.current = null;
          setPipWindow(null);
        });
        pipRef.current = opened;
        setPipWindow(opened);
      })
      .catch(() => {
        // The browser refused (no user gesture, or unsupported): stay in the current mode.
      });
  }, []);

  const close = useCallback(() => pipRef.current?.close(), []);

  // biome-ignore lint/plugin: the PiP window is a browser resource that must not outlive the layer
  useEffect(() => () => pipRef.current?.close(), []);

  return { available, pipWindow, open, close };
}
