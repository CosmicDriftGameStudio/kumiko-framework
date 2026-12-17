import type * as z from "zod";

// A missing value, or one that no longer parses (corrupt write, older shape), reads as absent.
export function parseStoredJson<TSchema extends z.ZodType>(
  raw: string | null,
  schema: TSchema,
): z.output<TSchema> | null {
  if (raw === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? parsed.data : null;
}
