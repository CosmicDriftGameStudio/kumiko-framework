export function closeTicketExample(id: string, other: string) {
  return {
    request: {
      endpoint: "/api/write",
      body: { type: "ticketing:write:ticket:close", payload: { id }, requestId: other },
    },
    response: {
      status: 200,
      body: {
        isSuccess: true,
        data: {
          id,
          other,
          createdAt: "2025-03-04T05:06:07.123456Z",
          label: "kpat_sample_value",
        },
        timestamp: "2025-03-04T05:06:07Z",
        nextCursor: "opaque",
        note: `see ${id}`,
      },
    },
  } as const;
}
