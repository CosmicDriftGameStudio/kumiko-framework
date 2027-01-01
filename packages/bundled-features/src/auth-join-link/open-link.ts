import type { TenantDb } from "@cosmicdrift/kumiko-framework/db";
import { type HandlerContext, isUuid, parseTenantId } from "@cosmicdrift/kumiko-framework/engine";
import { UnprocessableError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { AuthErrors } from "../auth-email-password/index.ts";
import { TokenPurpose, verifyToken } from "../shared/index.ts";
import { tenantTable } from "../tenant/index.ts";
import { type JoinLinkRow, joinLinksTable } from "./join-link.ts";

const CROSS_TENANT_REASON =
  "the anonymous holder of a signed join link has no tenant context; the token names the only tenant read or written";

export const TokenSchema = z.string().min(1).max(300);

export async function openLink(ctx: HandlerContext, token: string, secret: string) {
  const verified = verifyToken(token, TokenPurpose.joinLink, secret);
  if (!verified.ok) return undefined;
  const [tenant = "", linkId = ""] = verified.userId.split("/");
  if (!isUuid(linkId) || !ctx.systemDb) return undefined;
  const tenantId = parseTenantId(tenant);
  if (tenantId === null) return undefined;
  const db: TenantDb = ctx.systemDb.acknowledgeCrossTenant(CROSS_TENANT_REASON);
  const link = await db.fetchOne<JoinLinkRow>(joinLinksTable, { id: linkId, tenantId });
  if (!link) return undefined;
  const tenantRow = await db.fetchOne<{ readonly isEnabled: boolean; readonly name?: unknown }>(
    tenantTable,
    { id: tenantId },
  );
  if (!tenantRow?.isEnabled) return undefined;
  return { db, tenantId, tenantRow };
}

export function invalidJoinLink(): UnprocessableError {
  return new UnprocessableError(AuthErrors.invalidJoinLink, {
    i18nKey: "auth.errors.invalidJoinLink",
  });
}
