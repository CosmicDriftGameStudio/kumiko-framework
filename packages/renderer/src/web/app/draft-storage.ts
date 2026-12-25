// Browser-backed DraftStorage default for createKumikoApp.
//
// Persists a create-mode draftId per screen in `sessionStorage` — same-tab
// scope only (deliberately, unlike browser-locale.ts's localStorage): the
// draft row itself already survives a new tab / cleared storage via
// RenderEdit's `form-draft:query:list` mount-time fallback, so this is only
// about not losing the draftId on an accidental same-tab reload.

import { MAILTO_DRAFT_PREFIX, mailtoDraftOwnerPrefix } from "../../components/use-mailto-draft.ts";
import type { DraftStorage } from "../../index.ts";

const KEY_PREFIX = "kumiko:draft-id:";

function keyFor(screenId: string): string {
  return `${KEY_PREFIX}${screenId}`;
}

/** Default DraftStorage when createKumikoApp boots without one. Guards every
 *  sessionStorage call — Safari private mode and storage-disabled browsers
 *  throw on access, and a lost draftId just falls back to the `list` resume
 *  path (same UX as a genuinely cleared storage), not a broken form. */
export function createBrowserDraftStorage(): DraftStorage {
  return {
    getDraftId: (screenId) => {
      if (typeof sessionStorage === "undefined") return null;
      try {
        return sessionStorage.getItem(keyFor(screenId));
      } catch {
        return null;
      }
    },
    setDraftId: (screenId, draftId) => {
      // skip: no sessionStorage in this environment (SSR, disabled) — the
      // draftId just stays in-memory-only for this render.
      if (typeof sessionStorage === "undefined") return;
      try {
        sessionStorage.setItem(keyFor(screenId), draftId);
      } catch {
        // Persistence failure isn't fatal — the draft stays usable in the
        // current tab, only a reload would lose the draftId.
      }
    },
    clearDraftId: (screenId) => {
      // skip: no sessionStorage in this environment — nothing to clear.
      if (typeof sessionStorage === "undefined") return;
      try {
        sessionStorage.removeItem(keyFor(screenId));
      } catch {
        // skip: nothing to clean up if storage is unreachable.
      }
    },
  };
}

/** Signing out drops every unsent message; loading a session passes the person's id and drops
 *  only those of other people. */
export function clearMailtoDrafts(keepUserId?: string): void {
  if (typeof sessionStorage === "undefined") return;
  const kept = keepUserId === undefined ? undefined : keyFor(mailtoDraftOwnerPrefix(keepUserId));
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(keyFor(MAILTO_DRAFT_PREFIX))) continue;
      if (kept === undefined || !key.startsWith(kept)) sessionStorage.removeItem(key);
    }
  } catch {
    // skip: nothing to clean up if storage is unreachable.
  }
}
