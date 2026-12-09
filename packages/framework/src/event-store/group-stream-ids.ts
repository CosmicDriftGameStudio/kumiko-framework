export type StreamRef = {
  readonly tenantId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
};

export type StreamIdGroup = {
  readonly tenantId: string;
  readonly aggregateType: string;
  readonly aggregateId: string[];
};

// Side-state tables (snapshots, archive markers) are keyed by (tenantId, aggregateType, aggregateId):
// one delete per (tenantId, aggregateType) with the ids in a list, each stream once.
export function groupStreamIds(streams: Iterable<StreamRef>): StreamIdGroup[] {
  const groups = new Map<string, { group: StreamIdGroup; seen: Set<string> }>();
  for (const stream of streams) {
    const key = `${stream.tenantId}\u0000${stream.aggregateType}`;
    let entry = groups.get(key);
    if (entry === undefined) {
      entry = {
        group: { tenantId: stream.tenantId, aggregateType: stream.aggregateType, aggregateId: [] },
        seen: new Set(),
      };
      groups.set(key, entry);
    }
    if (entry.seen.has(stream.aggregateId)) continue;
    entry.seen.add(stream.aggregateId);
    entry.group.aggregateId.push(stream.aggregateId);
  }
  return [...groups.values()].map(({ group }) => group);
}
