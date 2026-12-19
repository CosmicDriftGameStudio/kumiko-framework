import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { isTeamLeader, lastSubstituteOf, namedMembers } from "../absence-members.ts";

// Choices of the absence form: a member can only pick themselves as the absent person.
export const absenceOptionsQuery = defineQueryHandler({
  name: "absence-options",
  schema: z.object({
    kind: z.enum(["person", "substitute"]),
    // For the substitute list: the absent person, who is left out and whose last substitute comes first.
    userId: z.string().optional(),
  }),
  access: {
    openToAll: {
      reason:
        "lists the members of the caller's own tenant (names only) for the absence form; " +
        "the tenant comes from the session",
    },
  },
  rateLimit: {
    disabled: true,
    reason:
      "tenant-scoped read that fills a form's choice list; a per-tenant bucket would throttle " +
      "the whole team, the L1 IP limit still applies",
  },
  description:
    "Lists the people of the caller's tenant for the absence form. As absent person the team leader sees everyone and a member only themselves; as substitute everyone except the absent person, the last substitute of that person first.",
  systemScope: true,
  handler: async (query, ctx) => {
    const { id: callerId, tenantId } = query.user;
    const db = ctx.systemDb.scopedTo(tenantId);
    const { kind, userId } = query.payload;
    if (kind === "person") {
      const people = await namedMembers(
        db,
        tenantId,
        isTeamLeader(query.user) ? undefined : [callerId],
      );
      return { rows: people.map((person) => ({ value: person.id, label: person.name })) };
    }
    const people = (await namedMembers(db, tenantId)).filter((person) => person.id !== userId);
    // Who stood in for someone else is for the team leader only, the order must not give it away.
    const mayKnowLast = userId !== undefined && (userId === callerId || isTeamLeader(query.user));
    const preferred = mayKnowLast ? await lastSubstituteOf(db, tenantId, userId) : undefined;
    const ordered = [
      ...people.filter((person) => person.id === preferred),
      ...people.filter((person) => person.id !== preferred),
    ];
    return { rows: ordered.map((person) => ({ value: person.id, label: person.name })) };
  },
});
