// @runtime client
// Rows of the ai-agent-permission entity list, as the framework's entity-list
// handler returns them: `{ rows, nextCursor }` (see kumiko-renderer's
// kumiko-screen.tsx, which reads the same contract).

export type PermissionRow = { readonly handlerQn: string };

function isPermissionRow(value: unknown): value is PermissionRow {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { readonly handlerQn?: unknown }).handlerQn === "string"
  );
}

/** Cursor of the next page, or null on the last page (or a malformed envelope). */
export function extractNextPermissionCursor(data: unknown): string | null {
  const cursor = (data as { readonly nextCursor?: unknown } | null | undefined)?.nextCursor;
  return typeof cursor === "string" ? cursor : null;
}

export function extractPermissionRows(data: unknown): readonly PermissionRow[] {
  const rows = (data as { readonly rows?: unknown } | null | undefined)?.rows;
  return Array.isArray(rows) ? rows.filter(isPermissionRow) : [];
}
