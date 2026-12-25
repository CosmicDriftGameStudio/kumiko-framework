import { selectMany, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { SessionUser, WriteResult } from "@cosmicdrift/kumiko-framework/engine";
import { failUnprocessable } from "@cosmicdrift/kumiko-framework/errors";
import { fileRefsTable } from "@cosmicdrift/kumiko-framework/files";
import { AGENT_REASONS } from "./types.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FileRefOwnerRow = {
  readonly id: string;
  readonly tenantId: string;
  readonly insertedById?: string | null;
};

/** For a write handler that takes fileRef ids (e.g. a `kumikoFileField`): the agent's label lock
 *  does not apply to a direct HTTP call, so the handler checks every id itself. A malformed,
 *  missing, deleted, foreign-tenant or foreign-uploader id fails the same way, so ids cannot be
 *  probed across tenants or users. The file_refs table records its uploader in `insertedById`,
 *  so the check is per user, not just per tenant; a file uploaded by a colleague is refused too. */
export async function assertOwnFileRefs(
  ctx: { readonly db: TenantDb; readonly user: Pick<SessionUser, "id" | "tenantId"> },
  ids: readonly string[],
): Promise<WriteResult<readonly string[]>> {
  const unique = [...new Set(ids)];
  const malformed = unique.find((id) => !UUID_PATTERN.test(id));
  if (malformed !== undefined) {
    return failUnprocessable(AGENT_REASONS.attachmentNotFound, { fileRefId: malformed });
  }
  if (unique.length === 0) return { isSuccess: true, data: ids };
  const rows = await selectMany<FileRefOwnerRow>(ctx.db, fileRefsTable, {
    id: { in: unique },
    isDeleted: false,
  });
  const ownIds = new Set(
    rows
      .filter((row) => row.tenantId === ctx.user.tenantId && row.insertedById === ctx.user.id)
      .map((row) => row.id),
  );
  const missing = unique.find((id) => !ownIds.has(id));
  if (missing !== undefined) {
    return failUnprocessable(AGENT_REASONS.attachmentNotFound, { fileRefId: missing });
  }
  return { isSuccess: true, data: ids };
}
