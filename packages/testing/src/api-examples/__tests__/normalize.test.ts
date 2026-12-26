import { describe, expect, test } from "bun:test";
import { normalizeApiExample } from "../normalize.ts";

const A = "3f2b8c1e-5a7d-4e0b-9c3a-1d2e3f4a5b6c";
const B = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

describe("normalizeApiExample", () => {
  const normalized = normalizeApiExample({
    request: {
      endpoint: "/api/write",
      body: { type: "ticketing:write:ticket:close", payload: { id: A }, requestId: B },
    },
    response: {
      status: 200,
      body: {
        isSuccess: true,
        data: {
          id: A,
          other: B,
          createdAt: "2025-03-04T05:06:07.123456Z",
          label: "kpat_sample_value",
        },
        timestamp: "2025-03-04T05:06:07Z",
        nextCursor: "opaque",
        note: `see ${A}`,
      },
    },
  });

  test("numbers uuids by first occurrence and keeps equal ids equal", () => {
    expect(normalized.request.body.payload).toEqual({ id: "00000000-0000-4000-8000-000000000001" });
    expect(normalized.response.body).toMatchObject({
      data: {
        id: "00000000-0000-4000-8000-000000000001",
        other: "00000000-0000-4000-8000-000000000002",
      },
      note: "see 00000000-0000-4000-8000-000000000001",
    });
  });

  test("known ids are numbered first, so a record keeps its number across recordings", () => {
    const later = normalizeApiExample(
      {
        request: { endpoint: "/api/query", body: { type: "a:query:b:get", payload: { id: B } } },
        response: { status: 200, body: { data: { id: B, parentId: A } } },
      },
      { knownIds: [A.toUpperCase(), B, A] },
    );
    expect(later.response.body).toEqual({
      data: {
        id: "00000000-0000-4000-8000-000000000002",
        parentId: "00000000-0000-4000-8000-000000000001",
      },
    });
  });

  test("fixes timestamps, request id, cursor and tokens", () => {
    expect(normalized.request.body.requestId).toBe("11111111-1111-4111-8111-111111111111");
    expect(normalized.response.body).toMatchObject({
      timestamp: "2026-01-15T09:30:00.000Z",
      nextCursor: "CURSOR",
      data: { createdAt: "2026-01-15T09:30:00.000Z", label: "kpat_EXAMPLE" },
    });
  });

  test("a null cursor stays null", () => {
    const result = normalizeApiExample({
      request: { endpoint: "/api/query", body: { type: "a:query:b:list", payload: {} } },
      response: { status: 200, body: { rows: [], nextCursor: null } },
    });
    expect(result.response.body).toEqual({ rows: [], nextCursor: null });
  });

  test("credentials in a payload never reach the recording", () => {
    const result = normalizeApiExample({
      request: {
        endpoint: "/api/write",
        body: {
          type: "a:write:token:create",
          payload: { name: "ci", currentPassword: "hunter2", mfaCode: "123456" },
        },
      },
      response: { status: 200, body: { isSuccess: true, data: { clientSecret: "s3cr3t" } } },
    });
    expect(result.request.body.payload).toEqual({
      name: "ci",
      currentPassword: "REDACTED",
      mfaCode: "REDACTED",
    });
    expect(result.response.body).toEqual({ isSuccess: true, data: { clientSecret: "REDACTED" } });
  });
});

describe("normalizeApiExample credential coverage", () => {
  const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";

  test("token-like keys are redacted, harmless counters are not", () => {
    const result = normalizeApiExample({
      request: { endpoint: "/api/write", body: { type: "a:write:b:c", payload: {} } },
      response: {
        status: 200,
        body: {
          isSuccess: true,
          data: {
            accessToken: "opaque-a",
            refreshToken: "opaque-b",
            apiKey: "k-1",
            api_key: "k-2",
            authorization: "Bearer abc",
            token: "opaque-c",
            credentials: "user:pass",
            tokenCount: 3,
            note: "visible",
          },
        },
      },
    });
    expect(result.response.body).toEqual({
      isSuccess: true,
      data: {
        accessToken: "REDACTED",
        refreshToken: "REDACTED",
        apiKey: "REDACTED",
        api_key: "REDACTED",
        authorization: "REDACTED",
        token: "REDACTED",
        credentials: "REDACTED",
        tokenCount: 3,
        note: "visible",
      },
    });
  });

  test("a JWT in an arbitrary string field is replaced", () => {
    const result = normalizeApiExample({
      request: { endpoint: "/api/write", body: { type: "a:write:b:c", payload: {} } },
      response: {
        status: 200,
        body: { isSuccess: true, data: { session: JWT, hint: `Bearer ${JWT}` } },
      },
    });
    const serialized = JSON.stringify(result.response.body);
    expect(serialized).not.toContain("c2lnbmF0dXJl");
    expect(serialized).toContain("eyJEXAMPLE.EXAMPLE.EXAMPLE");
  });
});

function recorded(data: Record<string, unknown>): unknown {
  return normalizeApiExample({
    request: { endpoint: "/api/write", body: { type: "a:write:b:c", payload: {} } },
    response: { status: 200, body: { data } },
  }).response.body;
}

describe("normalizeApiExample timestamps", () => {
  const window = (now: string, later: string) =>
    recorded({
      createdAt: now,
      updatedAt: later,
      start: "2030-01-15T22:00:00Z",
      end: "2030-01-15T23:30:00+00:00",
    });

  test("keeps order and distance, independent of when it was recorded", () => {
    const first = window("2026-03-01T10:00:00.001Z", "2026-03-01T10:00:00.450Z");
    expect(first).toEqual({
      data: {
        createdAt: "2026-01-15T09:30:00.000Z",
        updatedAt: "2026-01-15T09:30:00.000Z",
        start: "2026-02-14T09:30:00.000Z",
        end: "2026-02-14T11:00:00.000Z",
      },
    });
    expect(window("2027-07-09T23:59:59.900Z", "2027-07-10T00:00:00.100Z")).toEqual(first);
  });
});

describe("normalizeApiExample secrets in addresses", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    [
      "https://status.example.com/api/heartbeat/3f2b8c1e-5a7d-4e0b-9c3a-1d2e3f4a5b6c/Zm9vYmFy",
      "https://status.example.com/api/heartbeat/00000000-0000-4000-8000-000000000001/REDACTED",
    ],
    [
      "https://admin:hunter2@api.example.com/health?key=abc&verbose#part",
      "https://REDACTED@api.example.com/health?key=REDACTED&REDACTED#REDACTED",
    ],
    [
      "https://hooks.slack.com/services/T01/B02/xyz",
      "https://hooks.slack.com/services/REDACTED/REDACTED/REDACTED",
    ],
    ["see https://x.example/bot12345:AAbbCc/send", "see https://x.example/REDACTED/send"],
    ["/unsubscribe?token=abc", "/unsubscribe?token=REDACTED"],
    ["https://example.com/hook", "https://example.com/hook"],
    ["http://93.184.216.34/", "http://93.184.216.34/"],
  ];
  test.each(cases)("%s", (input, expected) => {
    expect(recorded({ url: input })).toEqual({ data: { url: expected } });
  });

  test("modifiedAt moves with version, so an example never shows a change without a change time", () => {
    const row = (version: number) => ({
      version,
      insertedAt: "2026-12-26T10:00:00.120Z",
      modifiedAt: "2026-12-26T10:00:00.120Z",
    });
    const example = normalizeApiExample({
      request: { endpoint: "/api/write", body: {} },
      response: { status: 200, body: { data: row(5), previous: row(4), first: row(1) } },
    });
    expect(example.response.body).toMatchObject({
      data: { modifiedAt: "2026-01-15T09:34:00.000Z" },
      previous: { modifiedAt: "2026-01-15T09:33:00.000Z" },
      first: { modifiedAt: "2026-01-15T09:30:00.000Z" },
    });
  });

  test("messages posted in the same test stand a minute apart, in their order", () => {
    const at = (postedAt: string) => ({ postedAt });
    const newestFirst = [at("2026-12-26T10:00:00.480Z"), at("2026-12-26T10:00:00.120Z")];
    const example = normalizeApiExample({
      request: { endpoint: "/api/query", body: {} },
      response: { status: 200, body: { data: { rows: newestFirst } } },
    });
    expect(example.response.body).toEqual({
      data: { rows: [at("2026-01-15T09:31:00.000Z"), at("2026-01-15T09:30:00.000Z")] },
    });
  });
});

describe("normalizeApiExample with addresses and chosen instants", () => {
  const record = (data: Record<string, string>) => ({
    request: { endpoint: "/api/write" as const, body: { type: "shop:write:order:place" } },
    response: { status: 200, body: { data } },
  });

  test("replaces the local machine by the public address", () => {
    const { response } = normalizeApiExample(
      record({
        a: "https://localhost:4174/status/page",
        b: "http://tenant.localhost/x",
        c: "http://127.0.0.1:3000/y",
        d: "https://example.org/z",
      }),
      { baseUrl: "https://status.example.com/" },
    );
    expect(response.body).toEqual({
      data: {
        a: "https://status.example.com/status/page",
        b: "https://status.example.com/x",
        c: "https://status.example.com/y",
        d: "https://example.org/z",
      },
    });
  });

  test("keeps instants the test chose while the others move to the example clock", () => {
    const chosen = "2030-01-15T22:00:00.000Z";
    const { response } = normalizeApiExample(
      record({ startsAt: chosen, createdAt: "2025-03-04T05:06:07.000Z" }),
      { fixedInstants: [chosen] },
    );
    expect(response.body).toEqual({
      data: { startsAt: chosen, createdAt: "2026-01-15T09:30:00.000Z" },
    });
  });
});
