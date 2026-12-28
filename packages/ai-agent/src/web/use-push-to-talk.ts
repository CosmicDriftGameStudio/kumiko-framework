import { useCallback, useEffect, useRef } from "react";
import { PUSH_TO_TALK_KEY_CODE } from "../constants.ts";
import { listenOnWindows, windowsOf } from "./owner-windows.ts";

/** A press shorter than this is a click (toggle); longer is hold-to-talk. */
export const HOLD_TO_TALK_MS = 250;

const INTERACTIVE_TARGET_SELECTOR =
  'input, textarea, select, button, a, [role="button"], [contenteditable]:not([contenteditable="false"])';

// Not `instanceof Element`: nodes of a Document-PiP window come from another realm, where that check is false.
function isElement(target: EventTarget | null): target is Element {
  return target !== null && "nodeType" in target && target.nodeType === Node.ELEMENT_NODE;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return isElement(target) && target.closest(INTERACTIVE_TARGET_SELECTOR) !== null;
}

export type PushToTalkRecorder = {
  readonly start: () => void;
  readonly stop: () => void;
  readonly pending: boolean;
};

/**
 * Hold Space (outside editable/interactive targets) or hold the mic button to talk.
 * The returned `consumeHoldClick` swallows the click that follows a completed button hold.
 */
export function usePushToTalk(
  enabled: boolean,
  recorder: PushToTalkRecorder,
  button: HTMLButtonElement | null,
): { readonly consumeHoldClick: () => boolean } {
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;
  const heldByKeyRef = useRef(false);
  const heldByButtonRef = useRef(false);
  const holdClickPendingRef = useRef(false);

  // biome-ignore lint/plugin: DOM integration: document key listeners, no framework equivalent
  useEffect(() => {
    // skip: push-to-talk disabled
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // skip: not the push-to-talk key
      if (event.code !== PUSH_TO_TALK_KEY_CODE) return;
      if (event.repeat) {
        // The held key keeps repeating, and every repeat would scroll the page.
        if (heldByKeyRef.current) event.preventDefault();
        // skip: key repeat never starts a take
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || isInteractiveTarget(event.target)) {
        // skip: modifier or interactive target owns the key
        return;
      }
      // skip: a recording start or stop is still pending
      if (recorderRef.current.pending) return;
      event.preventDefault();
      heldByKeyRef.current = true;
      recorderRef.current.start();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      // skip: not the push-to-talk key, or not held by the key
      if (event.code !== PUSH_TO_TALK_KEY_CODE || !heldByKeyRef.current) return;
      event.preventDefault();
      heldByKeyRef.current = false;
      recorderRef.current.stop();
    };
    const windows = windowsOf(button);
    const stopKeyDown = listenOnWindows(windows, "keydown", onKeyDown);
    const stopKeyUp = listenOnWindows(windows, "keyup", onKeyUp);
    return () => {
      stopKeyDown();
      stopKeyUp();
      if (heldByKeyRef.current) {
        heldByKeyRef.current = false;
        recorderRef.current.stop();
      }
    };
  }, [enabled, button]);

  // biome-ignore lint/plugin: DOM integration: the Button primitive exposes no pointer events, only its ref
  useEffect(() => {
    // skip: push-to-talk disabled or button not mounted
    if (!enabled || button === null) return;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => {
      if (holdTimer !== null) clearTimeout(holdTimer);
      holdTimer = null;
    };
    const onPointerDown = () => {
      // A hold whose click never arrived must not swallow the next press.
      holdClickPendingRef.current = false;
      // skip: a recording start or stop is still pending
      if (recorderRef.current.pending) return;
      clearTimer();
      holdTimer = setTimeout(() => {
        holdTimer = null;
        heldByButtonRef.current = true;
        recorderRef.current.start();
      }, HOLD_TO_TALK_MS);
    };
    const release = (clickFollows: boolean) => {
      clearTimer();
      // skip: button hold was not started
      if (!heldByButtonRef.current) return;
      heldByButtonRef.current = false;
      holdClickPendingRef.current = clickFollows;
      recorderRef.current.stop();
    };
    const onPointerUp = () => release(true);
    const onPointerAway = () => release(false);
    // A long press opens the context menu on touch devices and would cancel the hold.
    const onContextMenu = (event: Event) => event.preventDefault();
    button.addEventListener("contextmenu", onContextMenu);
    button.addEventListener("pointerdown", onPointerDown);
    button.addEventListener("pointerup", onPointerUp);
    button.addEventListener("pointerleave", onPointerAway);
    button.addEventListener("pointercancel", onPointerAway);
    return () => {
      clearTimer();
      button.removeEventListener("contextmenu", onContextMenu);
      button.removeEventListener("pointerdown", onPointerDown);
      button.removeEventListener("pointerup", onPointerUp);
      button.removeEventListener("pointerleave", onPointerAway);
      button.removeEventListener("pointercancel", onPointerAway);
    };
  }, [enabled, button]);

  const consumeHoldClick = useCallback(() => {
    const pending = holdClickPendingRef.current;
    holdClickPendingRef.current = false;
    return pending;
  }, []);

  return { consumeHoldClick };
}
