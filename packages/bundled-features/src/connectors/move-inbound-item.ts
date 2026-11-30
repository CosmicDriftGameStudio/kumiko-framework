import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { ensureFolderChain } from "./folder-chain.ts";
import { inboundItemExecutor } from "./schema/inbound-item.ts";

// Points a delivered item at a new path and source time: the folder chain is created as needed, the
// item row moves along. Same path and time is a no-op, so a plain redelivery writes no event.
// `gone` answers an item deleted meanwhile: nothing to move, the caller decides what that means.
export async function moveInboundItem(
  db: Parameters<typeof inboundItemExecutor.update>[2],
  user: SessionUser,
  item: { readonly id: string; readonly connectorId: string },
  target: { readonly relativePath: string; readonly sourceModifiedAt: Temporal.Instant },
) {
  const current = await inboundItemExecutor.detail({ id: item.id }, user, db);
  if (!current) return { isSuccess: true as const, gone: true as const };
  const { relativePath, sourceModifiedAt } = target;
  const samePath = current["relativePath"] === relativePath;
  const sameTime = String(current["sourceModifiedAt"]) === sourceModifiedAt.toString();
  if (samePath && sameTime) return { isSuccess: true as const, gone: false as const };
  let pathChanges: { relativePath: string; folderId: string | null } | undefined;
  if (!samePath) {
    const chain = await ensureFolderChain(
      item.connectorId,
      relativePath.split("/").slice(0, -1),
      user,
      db,
    );
    if (!chain.isSuccess) return { isSuccess: false as const, error: chain.error };
    pathChanges = { relativePath, folderId: chain.folderId };
  }
  const updated = await inboundItemExecutor.update(
    { id: item.id, version: current.version, changes: { ...pathChanges, sourceModifiedAt } },
    user,
    db,
  );
  return updated.isSuccess ? { isSuccess: true as const, gone: false as const } : updated;
}
