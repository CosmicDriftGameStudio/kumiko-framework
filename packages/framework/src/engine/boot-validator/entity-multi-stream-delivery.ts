// A multi-stream projection may only materialize a table with shared delivery.

import type { FeatureDefinition } from "../types/index.ts";
import { bootRuleError } from "./boot-rule.ts";
import { HANDLER_ACCESS_RULES } from "./entity-handler-access-rules.ts";

// `delivery: "per-instance"` with a `table` is a semantic trap:
// N dispatcher instances would write the same INSERT/UPDATE rows in parallel
// (races / duplicates), and a rebuild would affect only one row in
// kumiko_event_consumers (the SHARED_INSTANCE_SENTINEL row),
// while live cursors reside in per-instance rows → cursor divergence.
//
// The invariant is: per-instance consumers are side-effect-only (SSE,
// in-memory cache invalidation). Materializing a table requires
// shared delivery — it is exactly-once globally and gives the rebuild
// a single cursor to reset.
export function validateMultiStreamProjections(feature: FeatureDefinition): void {
  for (const [name, msp] of Object.entries(feature.multiStreamProjections)) {
    if (msp.delivery === "per-instance" && msp.table !== undefined) {
      throw bootRuleError(HANDLER_ACCESS_RULES.perInstanceWithTable, {
        message:
          `[Feature ${feature.name}] MultiStreamProjection "${name}" has delivery="per-instance" AND a backing table — ` +
          `that combination would make every dispatcher-instance write the same rows (duplicate INSERTs), and rebuild would reset only the shared cursor while live cursors live per-instance (cursor divergence). ` +
          `Use delivery="shared" (default) for table-materializing projections, or drop the table for side-effect-only consumers (SSE, in-memory caches).`,
      });
    }
  }
}
