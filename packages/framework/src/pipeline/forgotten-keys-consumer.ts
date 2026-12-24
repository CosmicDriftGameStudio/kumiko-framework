import {
  configuredPiiSubjectKms,
  distinctSubjects,
  isEncryptionUnavailable,
  ownKeyFields,
  type SubjectId,
} from "../crypto/index.ts";
import type { DbTx } from "../db/connection.ts";
import { entityEventName } from "../db/event-store-executor-context.ts";
import { selectMany } from "../db/query.ts";
import type { Registry } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import { deleteSnapshotsOfAggregate, eventsTable, type StoredEvent } from "../event-store/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";
import type { EventConsumer } from "./event-dispatcher.ts";

export const FORGOTTEN_KEYS_CONSUMER_NAME = "system:consumer:forgotten-keys";

const ERASE_REASON = "forgotten-keys";

const log = createFallbackLogger("kumiko:forgotten-keys");

/**
 * Destroys the keys of a forgotten row whose entity declares `keyDiesWithRow`, so its old events
 * become unreadable. Without the declaration the keys stay: other rows can be encrypted under
 * `user:<id>` too, and a destroyed key cannot be restored. It acts on the committed `forgotten`
 * event: an erasure that is rolled back never costs a key. The cursor starts at the beginning of the
 * log, so rows forgotten before this consumer existed are caught up as well.
 */
export function createForgottenKeysEventConsumer(registry: Registry): EventConsumer {
  return {
    name: FORGOTTEN_KEYS_CONSUMER_NAME,
    errorPolicy: { isTransientError: isEncryptionUnavailable },
    irreversibleWithoutEntryHandler: "high-risk-or-cron-pipeline",
    handler: async (event, _ctx, turn) => {
      const { aggregateType: entityName, aggregateId: id, tenantId } = event;
      // skip: only a forgotten row loses its keys
      if (event.type !== entityEventName(entityName, "forgotten")) return;
      const entity = registry.getEntity(entityName);
      // skip: no entity of this app, or one whose key others may use as well
      if (entity?.keyDiesWithRow !== true) return;
      const kms = configuredPiiSubjectKms();
      // skip: no key service and so no keys
      if (!kms) return;
      const ownKeys = distinctSubjects([
        ...ownKeyFields(entity, entityName, tenantId, { id }).map((field) => field.subject),
        // Mail about the row names it as recipient, so address and kept text are encrypted under this key.
        { kind: "user", userId: id },
      ]);
      if (!turn) {
        throw new InternalError({
          message: `${FORGOTTEN_KEYS_CONSUMER_NAME} needs the turn's transaction`,
        });
      }
      const streamEnds = await lastEventOfEachTenant(turn.tx, id);
      if (streamEnds.find((end) => end.tenantId === tenantId)?.version !== event.version) {
        log.warn(
          `${entityName} ${id} of tenant ${tenantId} is still in use after its forgotten event ${event.id}, its keys stay`,
        );
        return;
      }
      // They can hold the row in plaintext and would outlive its keys.
      await deleteSnapshotsOfAggregate(turn.tx, {
        tenantId,
        aggregateType: entityName,
        aggregateId: id,
      });
      // A key does not name the tenant, and user:<id> not even the entity: a living row with the same
      // id in another tenant keeps what it shares, until its own forgotten event.
      const living = streamEnds.filter(({ type }) => !type.endsWith(".forgotten"));
      const isShared = ({ kind }: SubjectId) =>
        living.some(({ aggregateType }) => kind === "user" || aggregateType === entityName);
      if (ownKeys.some(isShared)) {
        log.warn(
          `a row with the id of forgotten ${entityName} ${id} of tenant ${tenantId} lives in another tenant, the keys they share stay`,
        );
      }
      for (const subject of ownKeys.filter((key) => !isShared(key))) {
        await kms.eraseKey(subject, {
          requestId: ERASE_REASON,
          userId: event.metadata.userId,
          eraseReason: ERASE_REASON,
        });
      }
    },
  };
}

type StreamEnd = Pick<StoredEvent, "tenantId" | "aggregateType" | "version" | "type">;

async function lastEventOfEachTenant(tx: DbTx, aggregateId: string): Promise<StreamEnd[]> {
  const events = await selectMany<StreamEnd>(
    tx,
    eventsTable,
    { aggregateId },
    {
      fields: ["tenantId", "aggregateType", "version", "type"],
      orderBy: { col: "version", direction: "asc" },
    },
  );
  return [...new Map(events.map((event) => [event.tenantId, event])).values()];
}
