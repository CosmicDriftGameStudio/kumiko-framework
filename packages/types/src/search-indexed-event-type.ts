// SSE frame type the server sends once the search index holds a write. Search lists refetch on
// it, because the entity's own event frame often arrives before the index commit.
export const SEARCH_INDEXED_EVENT_TYPE = "search.indexed";
