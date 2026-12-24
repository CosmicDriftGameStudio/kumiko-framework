// Stored values are untrusted: only UUIDs reach a request, and path segments are
// encoded so an id like "../x" or "a?b" cannot redirect the request.
export function fileOriginalPath(fileId: string): string {
  return `/api/files/${encodeURIComponent(fileId)}`;
}

export function fileVariantPath(fileId: string, variant: string): string {
  return `${fileOriginalPath(fileId)}/variant/${encodeURIComponent(variant)}`;
}

export function fileDeletedPath(fileId: string): string {
  return `${fileOriginalPath(fileId)}/deleted`;
}
