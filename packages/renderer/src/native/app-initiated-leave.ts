let running = 0;

/** Runs a navigation the app itself decided on (after a save or delete), which a form's leave guard lets through. */
export function runAsAppInitiatedLeave(navigate: () => void): void {
  running += 1;
  try {
    navigate();
  } finally {
    running -= 1;
  }
}

// The navigator emits `beforeRemove` synchronously inside `dispatch`, so the flag is still set when the guard looks.
export function isAppInitiatedLeave(): boolean {
  return running > 0;
}
