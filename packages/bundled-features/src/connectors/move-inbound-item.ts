import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { VERSION_CONFLICT_CODE } from "@cosmicdrift/kumiko-framework/errors";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { ensureFolderChain } from "./folder-chain.ts";
import { inboundItemExecutor } from "./schema/inbound-item.ts";

const MAX_MOVE_ATTEMPTS = 3;

// The database keeps milliseconds while a source delivers finer instants, so a redelivery
// compares equal only on the stored precision.
function sameSourceTime(stored: unknown, delivered: Temporal.Instant): boolean {
  return (
    stored instanceof Temporal.Instant && stored.epochMilliseconds === delivered.epochMilliseconds
  );
}

// Points a delivered item at a new path and source time: the folder chain is created as needed, the
// item row moves along. Same path and time is a no-op, so a plain redelivery writes no event.
// `gone` answers an item deleted meanwhile: nothing to move, the caller decides what that means.
// Without `expectedVersion` a concurrent change to the item is retried on the fresh row, so the last
// delivery wins. With it the move applies only to that version: `stale` answers a changed item and
// leaves the decision to the caller, who read the version when it chose the target.
export async function moveInboundItem(
  db: Parameters<typeof inboundItemExecutor.update>[2],
  user: SessionUser,
  item: { readonly id: string; readonly connectorId: string },
  target: { readonly relativePath: string; readonly sourceModifiedAt: Temporal.Instant },
  expectedVersion?: number,
) {
  const { relativePath, sourceModifiedAt } = target;
  for (let attempt = 1; ; attempt += 1) {
    const current = await inboundItemExecutor.detail({ id: item.id }, user, db);
    if (!current) return { isSuccess: true as const, gone: true as const, stale: false as const };
    if (expectedVersion !== undefined && current.version !== expectedVersion) {
      return { isSuccess: true as const, gone: false as const, stale: true as const };
    }
    const samePath = current["relativePath"] === relativePath;
    if (samePath && sameSourceTime(current["sourceModifiedAt"], sourceModifiedAt)) {
      return { isSuccess: true as const, gone: false as const, stale: false as const };
    }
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
    if (updated.isSuccess) {
      return { isSuccess: true as const, gone: false as const, stale: false as const };
    }
    if (updated.error.code !== VERSION_CONFLICT_CODE) return updated;
    if (expectedVersion !== undefined) {
      return { isSuccess: true as const, gone: false as const, stale: true as const };
    }
    if (attempt >= MAX_MOVE_ATTEMPTS) return updated;
  }
}
