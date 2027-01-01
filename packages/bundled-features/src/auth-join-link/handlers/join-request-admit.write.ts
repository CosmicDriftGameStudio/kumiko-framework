// Letting someone in issues an ordinary invitation, so its role checks, limits and accept flows
// apply, and the person proves the address by opening the mail.

import { access, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import {
  AuthErrors,
  AuthHandlers,
  currentMembershipVersion,
} from "../../auth-email-password/index.ts";
import { decryptStoredPii, unprocessable } from "../../shared/index.ts";
import {
  isAdministratorRole,
  type JoinRequestRow,
  joinRequestExecutor,
  joinRequestsTable,
  ownDb,
  ownLink,
  READ_REASON,
} from "../join-link.ts";
import { joinRoles } from "../join-roles.ts";

// The invitation's id travels back so the member list counts it as this session's own change and
// shows it at once instead of holding it behind "1 new".
const invitationSchema = z.object({ invitationId: z.uuid() });

function admitted(kind: "already-member" | "invited", invitationId?: string) {
  return { kind, ...(invitationId !== undefined && { invitationId }) };
}

export function createJoinRequestAdmitHandler() {
  return defineWriteHandler({
    name: "join-request-admit",
    schema: z.object({ id: z.uuid(), role: z.string().min(1).max(50).optional() }),
    access: { roles: access.admin },
    systemScope: true,
    agent: { expose: false, risk: "high" },
    description:
      "Lets a person who asked through the open invite link in by mailing them an ordinary invitation. Takes the role of the link unless another one is named.",
    handler: async (event, ctx) => {
      const db = ownDb(ctx, event.user);
      const { id } = event.payload;
      const tenantId = event.user.tenantId;
      const row = await db.fetchOne<JoinRequestRow>(joinRequestsTable, { id, tenantId });
      if (!row) return writeFailure(new NotFoundError("join-request", id));
      // Optimistic lock: of two administrators tapping at once, only one passes this append.
      const claimed = await joinRequestExecutor.update(
        { id, version: row.version, changes: { announces: false } },
        event.user,
        db,
      );
      if (!claimed.isSuccess) return claimed;
      const email = await decryptStoredPii(row.email, "email", READ_REASON);
      const link = await ownLink(db, tenantId);
      const member = (await currentMembershipVersion(db, tenantId, email)) > 0;
      const removed = await joinRequestExecutor.forget({ id }, event.user, db);
      if (!removed.isSuccess) return removed;
      // An invitation would add the link's role to someone who already belongs.
      if (member) {
        return { isSuccess: true as const, data: admitted("already-member") };
      }
      // With the link switched off its role is gone: fall back to the lowest one.
      const role = event.payload.role ?? link?.role ?? joinRoles(event.user.roles, ctx)[0];
      if (role === undefined || isAdministratorRole(role)) {
        return unprocessable(AuthErrors.joinLinkAdminRole, "auth.errors.joinLinkAdminRole");
      }
      const name = await decryptStoredPii(row.name, "name", READ_REASON);
      const invited = await ctx.dispatch.write(AuthHandlers.inviteCreate, { email, role, name });
      if (!invited.isSuccess) return invited;
      const { invitationId } = invitationSchema.parse(invited.data);
      return { isSuccess: true as const, data: admitted("invited", invitationId) };
    },
  });
}
