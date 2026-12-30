# API rate limiting example in three layers

End-to-end rate limiting: L1 global-IP + L2 auth + L3 handler opt-in.

## What it shows

- Handler `rateLimit: { per, limit, windowSeconds }`
- Several buckets on one handler: `rateLimit: [{ per: "user", ... }, { per: "tenant+handler", ... }]`
- How L1/L2 from `buildServer` stack with L3

## Combined buckets

Pass a list to enforce several budgets on one handler, for example a per-caller and a per-tenant cap:

```ts illustration
r.writeHandler({
  // ...
  rateLimit: [
    { per: "user", limit: 2, windowSeconds: 3600 },
    { per: "tenant+handler", limit: 3, windowSeconds: 3600 },
  ],
});
```

Each bucket applies on its own. The check is all-or-nothing: if any bucket is exhausted the call
answers 429 `rate_limited` for that bucket (the one with the longest wait when several are
exhausted) and no bucket is charged. Each `per` may appear once; an empty list fails at boot.
An anonymous handler needs every bucket to be ip-keyed, and `{ disabled: true, reason }`
stays a single declaration.

## Cost per payload element

A bulk handler books one token per item instead of one per request. Declare `rateLimitCost`
next to `rateLimit`:

```ts illustration
r.writeHandler({
  // ...
  rateLimit: { per: "tenant+handler", limit: 20, windowSeconds: 600 },
  rateLimitCost: (payload) => payload.files.length,
});
```

The cost is computed from the validated payload and booked on every declared bucket, so a
schema-invalid payload costs nothing, while a payload rejected afterwards by a validation hook or
field roles still consumes its cost. Results below 1 count as 1. Because it books after the parse, boot rejects `rateLimitCost` on anonymous or ip-limited
handlers.

## Per-payload limits

A public write handler that mails an address typed by the caller is also limited per
address, so rotating IPs does not help against mail flooding. Declare it next to `rateLimit`:

```ts illustration
r.writeHandler({
  // ...
  access: { roles: ["anonymous"] },
  rateLimit: { per: "ip+handler", limit: 5, windowSeconds: 600 },
  additionalRateLimits: [{ per: { payloadField: "email" }, limit: 3, windowSeconds: 86400 }],
});
```

`additionalRateLimits` only complements `rateLimit`: an anonymous handler still needs a real,
ip-keyed `rateLimit` (boot fails otherwise), and `payloadField` must be a top-level string field
of the handler's Zod object schema. The value is trimmed, lowercased and HMAC-hashed into the
bucket key, so Redis never holds the address in plaintext. The check runs after schema
validation and before the handler, identically for matching and non-matching values, and is
skipped for system callers. Exceeding it answers 429 `rate_limited`.

### Per payload value and caller IP

`additionalRateLimits` also works on query handlers. With `scope: "ip"` the bucket counts per
(caller IP, payload value) instead of per value alone, so one caller cannot use up the budget of a
value for everybody else. Without a client IP (jobs, internal calls) the bucket is skipped.

```ts illustration
r.queryHandler({
  // ...
  additionalRateLimits: [
    { per: { payloadField: "caseId" }, scope: "ip", limit: 2, windowSeconds: 60 },
  ],
});
```

## Queries that keep answering while Redis is down

The buckets live in Redis. While it is disconnected, a handler with a `rateLimit` answers 503
`rate_limit_unavailable`. A query that only reads the database can opt out of that:

```ts illustration
r.queryHandler({
  // ...
  access: { roles: ["anonymous"] },
  rateLimit: { per: "ip", limit: 60, windowSeconds: 60, whenUnavailable: "allow" },
});
```

During the outage the same limit is counted per process, so N replicas together allow N times as
much. With several buckets every one of them must say `"allow"`. Boot rejects the option on write
and stream handlers.

## Extra routes

Hand-written `extraRoutes` take the same `rateLimit` as `r.httpRoute`. buildServer enforces it through the shared Redis store before the body limit, `verify()` and the handler, so the limit holds across replicas and restarts. `"ip+handler"` keeps one bucket per `METHOD path`, `"ip"` shares one bucket with every route that declares it.

```ts illustration
const badgeRoute: ExtraRouteDefinition = {
  method: "GET",
  path: "/badge.svg",
  entry: "anonymous",
  rateLimit: { per: "ip+handler", limit: 120, windowSeconds: 60 },
  handler,
};
```

## Visitor key

During an HTTP request every handler gets `ctx.visitorKey`, a keyed hash of the UTC day, the client IP and the User-Agent. The same browser gets the same key in every handler for one day, so a public page can count a visit once per visitor and day without storing the IP. It is absent in jobs and event consumers and when the client IP is unknown; skip the dedup then instead of merging callers. Keep it in short-lived records, never in events.

```ts illustration
r.queryHandler({
  name: "visitor-key",
  schema: z.object({}),
  handler: async (_event, ctx) => ({ visitorKey: ctx.visitorKey ?? null }),
  access: { roles: ["Admin", "User"] },
});
```

## Source

Feature entry point: `src/feature.ts`.

## Tests

Needs the Postgres from the repo root's `docker-compose.yml` (`docker compose up -d`); `TEST_DATABASE_URL` defaults to `postgresql://kumiko:kumiko@localhost:15432/kumiko_test`.

```bash
cd samples/recipes/rate-limiting
bun test
```
