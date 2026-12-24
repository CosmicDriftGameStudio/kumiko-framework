import { afterAll } from "bun:test";
import { liveMeiliConnection } from "@cosmicdrift/kumiko-testing/helpers";
import { Meilisearch } from "meilisearch";
import { createTextField } from "../../engine/index.ts";
import type { TenantId } from "../../engine/types/identifiers.ts";
import { generateId } from "../../utils/index.ts";
import { createMeilisearchAdapter, listIndexUids } from "../meilisearch-adapter.ts";
import { meilisearchTenantIndex } from "../meilisearch-adapter-internals.ts";
import type { SearchAdapter } from "../types.ts";

export const searchableText = createTextField({
  personal: false,
  reason: "test_fixture",
  required: true,
  maxLength: 100,
  searchable: true,
});

/** The ids `adapter` finds for `term`, best hit first. */
export async function hitIds(
  adapter: SearchAdapter,
  tenantId: TenantId,
  term: string,
  options?: Parameters<SearchAdapter["search"]>[2],
) {
  return (await adapter.search(tenantId, term, options)).map(({ entityId }) => entityId);
}

/**
 * The live Meilisearch for the enclosing describe, which has to skip without `meiliAvailable()`.
 * All index names start with `prefix`; they are deleted after the last test.
 */
export function liveMeili() {
  const { url, masterKey } = liveMeiliConnection();
  const client = new Meilisearch({ host: url, apiKey: masterKey });
  const prefix = `test_${generateId().replaceAll("-", "")}_`;
  const indexUids = async (startOfName = prefix) =>
    (await listIndexUids(client)).filter((uid) => uid.startsWith(startOfName));
  afterAll(async () => {
    const deletions = (await indexUids()).map((uid) => client.deleteIndex(uid));
    await client.tasks.waitForTasks(await Promise.all(deletions));
  });
  return {
    client,
    prefix,
    indexUids,
    indexOf: (tenantId: TenantId) => client.index(meilisearchTenantIndex(prefix, tenantId)),
    /** An adapter with an empty memory, as after a restart. */
    adapter(defaultFields?: string[], indexPrefix = prefix): SearchAdapter {
      const adapter = createMeilisearchAdapter({ url, apiKey: masterKey, indexPrefix });
      if (defaultFields) adapter.setDefaultConfig?.({ searchableFields: defaultFields });
      return adapter;
    },
  };
}
