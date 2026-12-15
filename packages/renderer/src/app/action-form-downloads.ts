import * as z from "zod";

// Parsed at the boundary: the handler result is untyped JSON, and a malformed entry must not
// turn into a button that saves garbage.
export const actionFormDownloadSchema = z.object({
  label: z.string().min(1),
  fileName: z.string().min(1),
  mimeType: z.string().min(1),
  content: z.string(),
});

export type ActionFormDownload = z.infer<typeof actionFormDownloadSchema>;

export function parseActionFormDownloads(resultData: unknown): readonly ActionFormDownload[] {
  if (typeof resultData !== "object" || resultData === null || !("downloads" in resultData)) {
    return [];
  }
  const parsed = z.array(actionFormDownloadSchema).safeParse(resultData.downloads);
  return parsed.success ? parsed.data : [];
}
