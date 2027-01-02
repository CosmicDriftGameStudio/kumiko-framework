---
title: "Token, errors and lists"
description: "Create a token for Helpdesk, choose its rights, and look up errors and lists."
---

An API token lets a script or another service call the Helpdesk API in your name. Its rights decide which data it may read or change.

## Create a token

1. Open Settings › API tokens.
2. Choose **Create a new token**.
3. Enter a name and set how many days the token is valid. Then pick a level in the row of each area: No access, Read, or Read and change. Only levels your role allows are offered. Create the token. If the page asks, confirm that it is you.
4. Copy the token. It starts with `kpat_` and is shown only once.

The token stops working when you change your password or leave the account. For a program that runs permanently, create it with a user of its own.

A token expires after 90 days unless you pick another expiry, at most 3650 days. If the app sends notifications, you get one 14 days before it expires.

## Use the token

Send the token in the `Authorization` header. Requests with a token need no cookie and no CSRF token.

**Example call**

```bash
curl -X POST \
  https://ticketing.example.com/api/query \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:query:ticket:detail",
  "payload": {
    "id": "00000000-0000-4000-8000-000000000001"
  }
}'
```

Replace `https://ticketing.example.com` in the examples with the address of your installation, and `$API_TOKEN` with your token.

## Rights

Without a choice the token has no access to an area. Otherwise there are two levels, “Read” and “Read and change”. The second also allows everything the first does. The name in code style is the one the token list shows.

| Area | Level | Calls |
| --- | --- | --- |
| Tickets | Read `tickets:read` | Show ticket, List tickets |
| Tickets | Read and change `tickets:write` | Close ticket, Create ticket, Update ticket |

## Rate limit

This app allows 60 calls per token every 60 seconds; the default is 120 per 60. Above that the API answers 429 `pat_rate_limited`.

## Revoke a token

Revoke a token in Settings › API tokens as soon as you stop using it. A token always acts with your current roles.

## Security

- Treat a token like a password. Keep it in a secret store, never in code, a repository, an app or web page, or a log.
- Give each script its own token with only the rights it needs.
- Revoke tokens you no longer use. Revoke a token at once if it may have leaked.

## Addresses

| Address | What it does |
| --- | --- |
| `POST /api/query` | Reads data. Never changes anything. |
| `POST /api/query-batch` | Runs several reads in one call. Each is checked on its own and a failing one does not affect the others. |
| `POST /api/write` | Changes data: create, update, delete or a specific action. |
| `POST /api/batch` | Runs several write calls together: either all or none. |

## Account

Send an API token in the `Authorization` header as `Bearer <token>`. Requests with a token need no cookie and no CSRF token. The token also fixes the account the request runs in, so you never send an account or tenant ID.

A browser frontend signs in instead of using a token: `POST /api/auth/login` with `email` and `password` sets the session cookie `kumiko_auth` (HttpOnly) and the cookie `kumiko_csrf`, which scripts can read. If the user has a second factor, the response is `{ mfaRequired: true, challengeToken }` and sets no cookies; send `{ challengeToken, code }` to `POST /api/auth/mfa/verify`, which then sets both cookies. `{ mfaSetupRequired: true, preauthSetupToken }` means the user must enroll a second factor first; start with `POST /api/auth/mfa/preauth-enable-start` and send `preauthSetupToken` and `accountLabel` (the email address that was entered). Which login methods exist depends on the app's configuration. The browser sends the session cookie with each call. Copy the value of `kumiko_csrf` into the `X-CSRF-Token` header on every write; a missing or wrong value is answered with 403 `csrf_token_mismatch`. With secure cookies (`auth.secureCookies`, on by default when `NODE_ENV=production`) and no `cookieDomain`, both cookie names carry the prefix `__Host-`. Read the CSRF cookie as `__Host-kumiko_csrf` first and fall back to `kumiko_csrf`. The server also rejects cookie requests that change data and come from a foreign `Origin` with 403 `origin_not_allowed`. The allowed origins are `auth.allowedOrigins` (exact match, no wildcards) or, if that is not set, the public origin of the app and the API's own host. If no public origin is known, or `auth.unsafeSkipOriginCheck: true` is set, there is no origin check and only the CSRF token protects writes. The server sets no CORS headers: a frontend on another origin cannot call the API from the browser directly. Serve it from the same origin, for example behind a reverse proxy, or call the API with a token from your own server.

## Request body

`type` is the name of the call, for example `ticketing:query:ticket:detail`. `payload` holds its fields. `requestId` is optional, see below. The payload may be nested at most 20 levels deep.

## Responses

A successful read returns `data`. A successful write returns `isSuccess: true` and `data`.

On failure the HTTP status is 4xx or 5xx and the body contains `error`. Write calls also return `isSuccess: false`. Branch on `error.code` and the status. `message` is meant for people and may change.

## Error codes

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `ambiguous_auth` | 400 | The request carried both a session cookie and a token. Send only one. |
| `validation_error` | 400 | The payload does not match the call's fields. `details` names the fields. `unknown_field` only appears when the `fields` list of a list query names a field it cannot return. Otherwise an unknown key in `payload` is ignored without an error, in write calls too, so check the spelling. |
| `invalid_token` | 401 | The token is unknown, revoked or expired. |
| `missing_token` | 401 | The `Authorization` header is missing. |
| `unauthenticated` | 401 | No valid credentials were sent. |
| `access_denied` | 403 | The token lacks the right for this call, or the call only exists in the app. Each call names it in its line “Right”. |
| `feature_disabled` | 403 | This function is switched off or not part of your plan. |
| `not_found` | 404 | The record does not exist or you cannot see it. |
| `conflict` | 409 | The change conflicts with the current state of the data. |
| `idempotent_replay` | 409 | An earlier call already saved this change, nothing was written twice. Treat it as a success. This is rare: if you repeat a call with the same `requestId`, you normally just get the first answer. |
| `precondition_failed` | 409 | A field of the record no longer has the value the change expected. Read the record again and retry. |
| `record_locked` | 409 | Another change holds a lock on the record. Retry shortly. |
| `unique_violation` | 409 | A record with this value already exists. |
| `version_conflict` | 409 | The record changed after you read it. Read it again and retry with the new `version`. |
| `unconfigured` | 422 | A setting this function needs is still empty. Set it up in the app first, then retry. |
| `unprocessable` | 422 | The data is valid, but a business rule rejects the change. `details.reason` names the rule. |
| `pat_rate_limited` | 429 | Too many calls with this token. Wait as many seconds as the `Retry-After` header says. |
| `rate_limited` | 429 | Too many calls. Wait as many seconds as the `Retry-After` header says. |
| `internal_error` | 500 | Unexpected server error. After a write call, first read whether the change arrived. If not, retry later. |
| `rate_limit_unavailable` | 503 | The rate limiter is temporarily unavailable, so the call was refused and nothing was changed. Retry shortly. |
| `member_read_timeout` | 504 | A read on the server took too long and was stopped. Retry later. |

## Versions and conflicts

Every record has a `version`. Calls with a field `version` take the one you read last. Calls without this field need none. If someone changed the record in between, the call fails with 409 `version_conflict`. Read the record again, check the change and send it with the new version.

## Lists

Calls that end in `:list` return lists and accept these fields:

| Field | Type | Description |
| --- | --- | --- |
| `changedSince` | string (date-time) | Return only rows inserted or changed at or after this ISO 8601 time. |
| `cursor` | string | Position from `nextCursor` of the previous page. |
| `limit` | integer | Rows per page, 50 by default, at most 200. |
| `search` | string | Full-text search across the searchable fields. |
| `sort` | string | Field to sort by. |
| `sortDirection` | "asc" \| "desc" | `asc` or `desc`. |
| `offset` | integer | Number of rows to skip. Prefer `cursor` for paging. |
| `totalCount` | boolean | Set `true` to also get `total`, the number of matching rows. |
| `includeDeleted` | boolean | Set `true` to include deleted rows. Only works for records that can be restored. |
| `onlyDeleted` | boolean | Set `true` to return only deleted rows. Only works for records that can be restored, and not together with `includeDeleted`. |
| `filter` | object | One field filter with `field`, `op` and `value`. `op` is one of `eq`, `ne`, `lt`, `gt`, `lte`, `gte`, `in`, `containsIgnoreCase`. |
| `filters` | array of object | Several field filters, each with `field`, `op` and `value`. `op` is one of `eq`, `ne`, `lt`, `gt`, `lte`, `gte`, `in`, `containsIgnoreCase`. |
| `namedFilter` | string | Name of a filter the app ships. |
| `aggregate` | object | Returns sums, averages or counts instead of single rows. `measures` is a list of up to 20 `{ field, kind }`, with `kind` one of `sum`, `avg`, `count`, `min` or `max`. The optional `groupBy` names the field to group by. |
| `fields` | array of string | Return only these stored fields. Rows then carry `id`, `version` and the named fields; computed fields are missing. An unknown name fails with `unknown_field`. |

The response contains `rows` and `nextCursor`. For the next page send `nextCursor` as `cursor`. On the last page `nextCursor` is `null`.

## Batches

`POST /api/batch` takes `commands`, a list of `{ type, payload }` write calls. They run in one transaction: if one fails, none takes effect. The response then has `isSuccess: false`, the `error` and `failedIndex`, the position of the failed call counted from 0. `POST /api/query-batch` takes `queries`, a list of 1 to 50 read calls `{ type, payload }`. The response has `results` in the same order, each with `data` or `error`.

## Safe retries

Send a `requestId` with write and batch calls, any string that is unique per change. If the connection drops, send the same call with the same `requestId` again within 60 seconds: you get the first result and the change does not run twice.
