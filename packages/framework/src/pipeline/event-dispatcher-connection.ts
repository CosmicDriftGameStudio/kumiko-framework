import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import { BUN_SQL_CONNECTION_ERROR_CODES } from "../db/bun-sql-connection-codes.ts";
import type { PgListenSubscription } from "../db/connection.ts";
import { extractPgError } from "../db/pg-error.ts";
import { EVENTS_PUBSUB_CHANNEL } from "../event-store/event-store.ts";
import { emitEventDispatcherListenConnected } from "../observability/standard-metrics.ts";
import type { ConsumerPassDeps } from "./event-dispatcher-consumer-pass.ts";
import { consumerInstanceId, selectIdleConsumerKeys } from "./event-dispatcher-delivery.ts";

// Only these say the database socket itself is gone; timeouts, schema or pool errors do not
// imply the dedicated LISTEN connection dropped. Raw socket codes (ECONNRESET, ...) are not
// counted: the driver reports a lost connection as ERR_POSTGRES_CONNECTION_*.
const CONNECTION_LOSS_CODES: ReadonlySet<string> = new Set([
  ...BUN_SQL_CONNECTION_ERROR_CODES,
  "57P01",
]);

function isConnectionLossError(e: unknown): boolean {
  const code = extractPgError(e)?.code;
  return code !== undefined && CONNECTION_LOSS_CODES.has(code);
}

// The dispatcher's two views of the database outside a consumer transaction: the LISTEN wake-up
// and the idle pre-check. Both drive the listen-connected gauge.
export function createDatabaseSignals(input: Pick<ConsumerPassDeps, "options" | "meter" | "log">) {
  const { options, meter, log } = input;
  // Log the pre-check failure once per outage, not once per poll tick.
  let idlePreCheckErrorLogged = false;
  // Restores the gauge after a connection-loss error flipped it to 0.
  let listenSubscribed = false;
  let pgSubscription: PgListenSubscription | null = null;

  // Lock-free, once per pass, so an idle deployment pays no row lock + WAL record per consumer per
  // tick. A failure must not abort the pass (callers swallow the rejection): "nothing proven idle"
  // routes every consumer through its own error handling instead.
  async function selectIdleKeys(): Promise<ReadonlySet<string>> {
    try {
      const idleKeys = await selectIdleConsumerKeys(
        options.db,
        options.consumers.map((consumer) => ({
          name: consumer.name,
          instanceId: consumerInstanceId(consumer, options.instanceId),
        })),
      );
      if (idlePreCheckErrorLogged) {
        idlePreCheckErrorLogged = false;
        emitEventDispatcherListenConnected(meter, listenSubscribed);
        log.info("idle pre-check recovered, database reachable again");
      }
      return idleKeys;
    } catch (e) {
      if (!idlePreCheckErrorLogged) {
        idlePreCheckErrorLogged = true;
        // A lost DB socket takes the LISTEN peer down with it; other pre-check failures
        // (statement_timeout, pool exhaustion, schema errors) say nothing about LISTEN.
        if (isConnectionLossError(e)) emitEventDispatcherListenConnected(meter, false);
        log.error(
          `idle pre-check failed, falling back to per-consumer locking every tick until it recovers: ${errorMessageOf(e)}`,
        );
      }
      return new Set();
    }
  }

  // Wake-up on the channel event-store.append notifies on commit. The gauge is 0 on initial
  // connect failure, unlisten() and detected outages; an outage shorter than one tick goes unseen.
  async function listen(onNotify: () => void): Promise<void> {
    emitEventDispatcherListenConnected(meter, false);
    // skip: no client to LISTEN with, the poll timer alone drives the passes
    if (!options.pgClient) return;
    try {
      // onlisten also fires when the driver's own re-LISTEN lands after a drop. Never unlisten()
      // + listen() by hand: that leaves duplicate listeners.
      // ponytail: no own LISTEN reconnect, the backoff gap is polled; add a dedicated LISTEN
      // connection if prod wires a pgClient and that latency matters.
      pgSubscription = await options.pgClient.listen(EVENTS_PUBSUB_CHANNEL, onNotify, () => {
        listenSubscribed = true;
        emitEventDispatcherListenConnected(meter, true);
      });
    } catch (e) {
      emitEventDispatcherListenConnected(meter, false);
      log.error("pg LISTEN failed", { err: errorMessageOf(e) });
    }
  }

  async function unlisten(): Promise<void> {
    // skip: never subscribed
    if (!pgSubscription) return;
    // Called on the subscription, not detached: unlisten may rely on `this`.
    await pgSubscription.unlisten().catch(() => {
      // skip: unlisten failure only matters during shutdown
    });
    pgSubscription = null;
    listenSubscribed = false;
    emitEventDispatcherListenConnected(meter, false);
  }

  return { selectIdleKeys, listen, unlisten };
}
