import { failNotFound, failTransition } from "@cosmicdrift/kumiko-framework/errors";
import type { TicketStatus } from "../constants.ts";
import { ticketExecutor, ticketTable } from "../entities.ts";

// Without this guard a mid-risk close could undo a high-risk purge, which is
// exactly what the risk tiers are meant to prevent.
export async function transitionTicket(
  payload: { readonly id: string; readonly version: number },
  to: TicketStatus,
  allowedFrom: readonly TicketStatus[],
  user: Parameters<typeof ticketExecutor.update>[1],
  db: Parameters<typeof ticketExecutor.update>[2],
) {
  const [current] = await db.selectMany(ticketTable, { id: payload.id }, { limit: 1 });
  if (!current) return failNotFound("ticket", payload.id);
  const from = String(current["status"]);
  if (!allowedFrom.some((allowed) => allowed === from)) {
    return failTransition(from, to, allowedFrom);
  }
  return ticketExecutor.update(
    { id: payload.id, version: payload.version, changes: { status: to } },
    user,
    db,
  );
}
