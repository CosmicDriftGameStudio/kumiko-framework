import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import { parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import type * as z from "zod";
import { clampCount } from "./clamp-count.ts";

export const MAX_PAGE_SIZE = 200;
const DEFAULT_PAGE_SIZE = 50;

export type PageRequest = { readonly limit?: number; readonly cursor?: string };

export const pageSizeOf = (limit: number | undefined) =>
  clampCount(limit, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);

/**
 * Reads a paged list to its end, for an export or an erasure: a page left out would cut it without
 * a trace. `read` passes `page` on to a `list` call, `rowsOf` picks its rows.
 */
export async function allPages<Page extends { readonly nextCursor: string | null }, Row>(
  read: (page: PageRequest) => Promise<Page>,
  rowsOf: (page: Page) => readonly Row[],
): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: string | undefined;
  do {
    const request = { limit: MAX_PAGE_SIZE, ...(cursor !== undefined && { cursor }) };
    const page = await read(request);
    rows.push(...rowsOf(page));
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return rows;
}

// An entity read in a tenant also returns the system tenant's rows; game data never crosses tenants.
export const ownTenant = (tenantId: string) =>
  ({ field: "tenantId", op: "eq", value: tenantId }) as const;

export const encodeCursor = (position: object) =>
  Buffer.from(JSON.stringify(position)).toString("base64url");

export function decodeCursor<T>(schema: z.ZodType<T>, text: string): T {
  const json = parseJsonSafe<unknown>(Buffer.from(text, "base64url").toString("utf8"), null);
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new UnprocessableError("invalid_cursor");
  return parsed.data;
}
