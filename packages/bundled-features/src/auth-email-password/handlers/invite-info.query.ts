// Tenant-Invite magic-link: anonymous, read-only lookup so the invite
// acceptance page can pre-fill the email and choose between the
// accept-with-login (Branch 2) and signup-complete (Branch 3) forms before
// the user submits anything. Unlike the accept handlers, this never touches
// the token store — the token is not burned and stays usable for the
// actual accept call.

import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineQueryHandler, isUuid, type TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { decryptStoredPii } from "../../shared/index.ts";
import {
  decryptTenantNames,
  INVITATION_STATUS,
  isInvitingTenantEnabled,
  readInvitationEmail,
  tenantInvitationsTable,
  tenantTable,
} from "../../tenant/index.ts";
// kumiko-lint-ignore cross-feature-import login-style account lookup, same as invite-accept-with-login
import { userTable } from "../../user/schema/user.ts";
import { getInvitationIdForToken } from "../invite-token-store.ts";
import { AuthErrors } from "../web/constants.ts";

const InviteInfoSchema = z.object({
  token: z.string().min(1),
});

export type InviteInfoData = {
  readonly email: string;
  readonly hasAccount: boolean;
  readonly role: string;
  readonly inviterName?: string;
  readonly companyName?: string;
};

const READ_PENDING_INVITATION_REASON =
  "reads the pending invitation by id, then its tenant's name, for the anonymous invite-info lookup; the caller has no tenant context yet";

// Every failure branch (unknown/expired token, non-pending invitation, no
// redis) collapses onto the same invalidInviteToken code as the accept
// handlers — anti-enumeration, same contract as invite-accept-with-login.
function throwInvalidInviteToken(): never {
  throw new UnprocessableError(AuthErrors.invalidInviteToken, {
    i18nKey: "auth.errors.invalidInviteToken",
  });
}

export const inviteInfoQuery = defineQueryHandler({
  name: "invite-info",
  schema: InviteInfoSchema,
  access: { roles: ["anonymous"] },
  rateLimit: { per: "ip+handler", limit: 20, windowSeconds: 60 },
  agent: { expose: false },
  escapeHatch: {
    grants: ["unsafeRaw"],
    reason: READ_PENDING_INVITATION_REASON,
  },
  description:
    "Anonymous, read-only invite lookup for the invite-acceptance page: reveals the invited " +
    "email, whether it has an account, the role, and the inviter and company names to the holder " +
    "of a live link, without consuming the token.",
  handler: async (query, ctx) => {
    if (!ctx.services.redis) throwInvalidInviteToken();

    const invitationId = await getInvitationIdForToken(ctx.services.redis, query.payload.token);
    if (!invitationId) throwInvalidInviteToken();

    type InvitationRow = {
      readonly status: string;
      readonly email: string;
      readonly role: string;
      readonly tenantId: TenantId;
      readonly invitedBy: string | null;
    };

    const invitation = await fetchOne<InvitationRow>(
      ctx.db.unsafeRawAllTenants(),
      tenantInvitationsTable,
      {
        id: invitationId,
      },
    );
    if (
      !invitation ||
      invitation.status !== INVITATION_STATUS.pending ||
      !(await isInvitingTenantEnabled(ctx.db.unsafeRawAllTenants(), invitation.tenantId))
    ) {
      throwInvalidInviteToken();
    }

    const invitationEmail = await readInvitationEmail(
      invitationId,
      invitation.email,
      "auth:invite-info",
    );

    const account = await ctx.db.global(userTable).fetchOne<{ readonly id: string }>({
      email: invitationEmail,
      isDeleted: false,
    });

    // Stored encrypted for the inviter. Not a user id for a provisioning invite (issued by the
    // system identity, which has no user row) or once the inviter is anonymized or erased.
    const inviterId =
      invitation.invitedBy === null
        ? null
        : await decryptStoredPii(invitation.invitedBy, "invitedBy", "auth:invite-info");
    const inviter =
      inviterId !== null && isUuid(inviterId)
        ? await ctx.db.global(userTable).fetchOne<{ readonly displayName: string | null }>({
            id: inviterId,
          })
        : undefined;
    const inviterName = inviter?.displayName
      ? await decryptStoredPii(inviter.displayName, "displayName", "auth:invite-info")
      : null;
    const tenantRow = await fetchOne<{ readonly name?: unknown }>(
      ctx.db.unsafeRawAllTenants(),
      tenantTable,
      { id: invitation.tenantId },
    );
    const [tenant] = tenantRow ? await decryptTenantNames([tenantRow], "auth:invite-info") : [];

    const data: InviteInfoData = {
      email: invitationEmail,
      hasAccount: account !== undefined,
      role: invitation.role,
      ...(inviterName && { inviterName }),
      ...(typeof tenant?.name === "string" && tenant.name !== "" && { companyName: tenant.name }),
    };
    return data;
  },
});
