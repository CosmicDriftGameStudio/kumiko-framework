import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { failNotFound } from "@cosmicdrift/kumiko-framework/errors";
import { ensureFolderChain } from "./folder-chain.ts";
import { inboundItemExecutor } from "./schema/inbound-item.ts";

// Points a delivered item at a new path: the folder chain is created as needed, the item row moves
// along. The same path is a no-op, so a plain redelivery writes no event.
export async function moveInboundItem(
  db: Parameters<typeof inboundItemExecutor.update>[2],
  user: SessionUser,
  item: { readonly id: string; readonly connectorId: string },
  relativePath: string,
) {
  const current = await inboundItemExecutor.detail({ id: item.id }, user, db);
  if (!current) return failNotFound("inbound-item", item.id);
  if (current["relativePath"] === relativePath) return { isSuccess: true as const };
  const chain = await ensureFolderChain(
    item.connectorId,
    relativePath.split("/").slice(0, -1),
    user,
    db,
  );
  if (!chain.isSuccess) return { isSuccess: false as const, error: chain.error };
  return inboundItemExecutor.update(
    {
      id: item.id,
      version: current.version,
      changes: { relativePath, folderId: chain.folderId },
    },
    user,
    db,
  );
}
