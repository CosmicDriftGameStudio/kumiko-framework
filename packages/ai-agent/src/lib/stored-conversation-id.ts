// @runtime client
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A stored conversation id is only trusted when it is a UUID; anything else (tampered or stale) is dropped. */
export function validStoredConversationId(stored: string | null): string | null {
  return stored !== null && UUID_PATTERN.test(stored) ? stored : null;
}
