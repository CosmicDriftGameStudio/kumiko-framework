// SSE frame type the server sends once the search index holds a write. Search lists refetch on
// it, because the entity's own event frame often arrives before the index commit.
export const SEARCH_INDEXED_EVENT_TYPE = "search.indexed";

// SSE frame type for a changed data source (a multi-stream projection or a store table named in a
// query's liveSources). The frame carries no id and no version: the client refetches the query.
export const SOURCE_CHANGED_EVENT_TYPE = "source.changed";
