import type { Context } from "hono";

// Same envelope shape the dispatcher routes answer with.
export function patError(c: Context, status: 403 | 405, code: string, message: string): Response {
  return c.json({ error: { code, httpStatus: status, message } }, status);
}
