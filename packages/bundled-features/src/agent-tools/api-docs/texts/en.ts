import type { ApiDocsTexts } from "./types.ts";

export const enApiDocsTexts = {
  text: {
    "overview.title": "Getting started",
    "overview.description": "What you need and your first calls to the HTTP API.",
    "overview.intro":
      "Every call is a POST with a JSON body. `type` names the call, `payload` carries its fields.",
    "overview.endpoints.heading": "Addresses",
    "overview.endpoints.query": "Reads data. Never changes anything.",
    "overview.endpoints.write": "Changes data: create, update, delete or a specific action.",
    "overview.endpoints.batch": "Runs several write calls in one transaction.",
    "overview.endpoints.queryBatch":
      "Runs several reads in one request. Each is checked on its own and a failing one does not affect the others.",
    "overview.auth.heading": "Authentication",
    "overview.auth.body":
      "Send an API token in the `Authorization` header as `Bearer <token>`. Requests with a token need no cookie and no CSRF token. The token also fixes the account the request runs in, so you never send an account or tenant ID.\n\nA browser frontend signs in instead of using a token: `POST /api/auth/login` with `email` and `password` sets the session cookie `kumiko_auth` (HttpOnly) and the cookie `kumiko_csrf`, which scripts can read. If the user has a second factor, the response is `{ mfaRequired: true, challengeToken }` and sets no cookies; send `{ challengeToken, code }` to `POST /api/auth/mfa/verify`, which then sets both cookies. `{ mfaSetupRequired: true, preauthSetupToken }` means the user must enroll a second factor first; start with `POST /api/auth/mfa/preauth-enable-start` and send `preauthSetupToken` and `accountLabel` (the email address that was entered). Which login methods exist depends on the app's configuration. The browser sends the session cookie with each call. Copy the value of `kumiko_csrf` into the `X-CSRF-Token` header on every write; a missing or wrong value is answered with 403 `csrf_token_mismatch`. With secure cookies (`auth.secureCookies`, on by default when `NODE_ENV=production`) and no `cookieDomain`, both cookie names carry the prefix `__Host-`. Read the CSRF cookie as `__Host-kumiko_csrf` first and fall back to `kumiko_csrf`. The server also rejects cookie requests that change data and come from a foreign `Origin` with 403 `origin_not_allowed`. The allowed origins are `auth.allowedOrigins` (exact match, no wildcards) or, if that is not set, the public origin of the app and the API's own host. If no public origin is known, or `auth.unsafeSkipOriginCheck: true` is set, there is no origin check and only the CSRF token protects writes. The server sets no CORS headers: a frontend on another origin cannot call the API from the browser directly. Serve it from the same origin, for example behind a reverse proxy, or call the API with a token from your own server.",
    "overview.body.heading": "Request body",
    "overview.body.body":
      "`type` is the name of the call, for example `{exampleType}`. `payload` holds its fields. `requestId` is optional, see below. The payload may be nested at most {maxDepth} levels deep.",
    "overview.responses.heading": "Responses",
    "overview.responses.success":
      "A successful read returns `data`. A successful write returns `isSuccess: true` and `data`.",
    "overview.responses.error":
      "On failure the HTTP status is 4xx or 5xx and the body contains `error`. Write calls also return `isSuccess: false`. Branch on `error.code` and the status. `message` is meant for people and may change.",
    "overview.errors.heading": "Error codes",
    "overview.errors.columns": "Code | HTTP status | Meaning",
    "overview.versions.heading": "Versions and conflicts",
    "overview.versions.body":
      "Every record has a `version`. An update takes the `version` you read last. If someone changed the record in between, the call fails with 409 `version_conflict`. Read the record again, check the change and send it with the new version.",
    "overview.lists.heading": "Lists",
    "overview.lists.intro": "Calls that end in `:list` return lists and accept these fields:",
    "overview.lists.columns": "Field | Type | Description",
    "overview.lists.response":
      "The response contains `rows` and `nextCursor`. For the next page send `nextCursor` as `cursor`. On the last page `nextCursor` is `null`.",
    "overview.batch.heading": "Batches",
    "overview.batch.body":
      "`POST /api/batch` takes `commands`, a list of `{ type, payload }` write calls. They run in one transaction: if one fails, none takes effect. The response then has `isSuccess: false`, the `error` and `failedIndex`, the position of the failed command counted from 0.",
    "overview.retry.heading": "Safe retries",
    "overview.retry.body":
      "Send a `requestId` with write and batch calls, any string that is unique per change. If the connection drops, send the same call with the same `requestId` again within {seconds} seconds: you get the first result and the change does not run twice.",
    "tokens.title": "Token, errors and lists",
    "tokens.description":
      "Create a token for {appName}, choose its rights, and look up errors and lists.",
    "tokens.intro":
      "An API token lets a script or another service call the {appName} API in your name. Its rights decide which data it may read or change.",
    "tokens.create.heading": "Create a token",
    "tokens.create.step1": "Open {menuPath}.",
    "tokens.create.step2": "Choose **{createLabel}**.",
    "tokens.create.step3":
      "Enter a name and set how many days the token is valid. Then pick a level in the row of each area: No access, Read, or Read and change. Only levels your role allows are offered. Create the token. If the page asks, confirm that it is you.",
    "tokens.create.step4": "Copy the token. It starts with `kpat_` and is shown only once.",
    "tokens.expiry":
      "A token expires after {defaultDays} days unless you pick another expiry, at most {maxDays} days. If the app sends notifications, you get one {reminderDays} days before it expires.",
    "tokens.use.heading": "Use the token",
    "tokens.use.body":
      "Send the token in the `Authorization` header. Requests with a token need no cookie and no CSRF token.",
    "tokens.scopes.heading": "Rights",
    "tokens.scopes.intro":
      "Each area has two levels. Read and change includes everything Read allows. The name in code style is the one the token list shows.",
    "tokens.scopes.columns": "Area | Level | Calls",
    "tokens.rateLimit.heading": "Rate limit",
    "tokens.rateLimit":
      "Each token may send {max} requests per {windowSeconds} seconds. Above that the API answers 429 `pat_rate_limited`.",
    "tokens.revoke.heading": "Revoke a token",
    "tokens.revoke.body":
      "Revoke a token in {menuPath} as soon as you stop using it. A token always acts with your current roles.",
    "tokens.security.heading": "Security",
    "tokens.security.item1":
      "Treat a token like a password. Keep it in a secret store, never in code, a repository, an app or web page, or a log.",
    "tokens.security.item2": "Give each script its own token with only the rights it needs.",
    "tokens.security.item3":
      "Revoke tokens you no longer use. Revoke a token at once if it may have leaked.",
    "reference.description":
      "{scopeLabel}: every call with its fields, an example and the possible errors.",
    "reference.right": "Right",
    "reference.endpoint": "Address",
    "reference.fields.columns": "Field | Type | Required | Description",
    "reference.yes": "yes",
    "reference.no": "no",
    "reference.noFields": "This call takes no fields.",
    "reference.exampleRequest": "Example request",
    "reference.exampleResponse": "Example response",
    "reference.status": "Status: {status}",
    "events.title": "Webhook events",
    "events.description": "Webhook events: when they are sent and what their payload contains.",
    "events.intro":
      "A webhook event tells your system that something changed. Every event has a name, a version and a payload.",
    "events.delivery.heading": "Delivery",
    "events.versions.heading": "Versions",
    "events.versions.body":
      "Adding an optional field keeps the version. A breaking change, such as removing or renaming a field or changing its type, gets a new version.",
    "events.list.heading": "Events",
    "events.version": "Version",
    "events.example": "Example payload",
    "events.noFields": "This event carries no fields.",
    "events.entity.created": "A record of type {entity} was created.",
    "events.entity.updated": "A record of type {entity} was updated.",
    "events.entity.deleted": "A record of type {entity} was deleted.",
    "overview.need.heading": "What you need",
    "overview.firstCall.heading": "Your first call",
    "overview.failures.heading": "When a call fails",
    "overview.endpoints.columns": "Address | What it does",
    "level.read": "Read",
    "level.write": "Read and change",
    "reference.tasks.columns": "What you want to do | Name in `type`",
    "reference.errors": "Possible errors",
    "reference.everyCall.heading": "Errors of every call",
    "events.overview.columns": "Event | When it is sent | Identified by",
    "address.note":
      "Replace {baseUrl} in the examples with the address of your installation, and `$API_TOKEN` with your token.",
    "overview.token":
      "Create a token in {menuPath} with **{createLabel}**. The steps and the rights are explained under {tokensTitle}.",
    "overview.rights": "Your token needs these rights: {rights}.",
    "overview.failures.body":
      "A failed call answers with status 4xx or 5xx. `error.code` says why, for example:",
    "overview.noResponse":
      "No answer at all? Send the same write call again with the same `requestId` within {seconds} seconds, then nothing happens twice.",
    "overview.allErrors": "All error codes are listed under {tokensTitle}.",
    "tokens.create.warning":
      "The token stops working when you change your password or leave the account. For a program that runs permanently, create it with a user of its own.",
    "reference.requestId":
      "`requestId` is optional but recommended: use a new one for every call. If you get no answer, send the same call with the same `requestId` again within {seconds} seconds: you get the first result and nothing happens twice.",
    "reference.listCall":
      "This call returns a list and takes the shared list fields, see {tokensTitle}.",
  },
  errorMeanings: {
    validation_error: "The payload does not match the call's fields. `details` names the fields.",
    unauthenticated: "No valid credentials were sent.",
    missing_token: "The `Authorization` header is missing.",
    invalid_token: "The token is unknown, revoked or expired.",
    ambiguous_auth: "The request carried both a session cookie and a token. Send only one.",
    access_denied:
      "The token lacks the right for this call, or this address does not accept tokens.",
    feature_disabled: "This function is switched off or not part of your plan.",
    not_found: "The record does not exist or you cannot see it.",
    conflict: "The change conflicts with the current state of the data.",
    version_conflict:
      "The record changed after you read it. Read it again and retry with the new `version`.",
    precondition_failed:
      "A field of the record no longer has the value the change expected. Read the record again and retry.",
    record_locked: "Another change holds a lock on the record. Retry shortly.",
    idempotent_replay:
      "The action had already written this change internally under its own duplicate key, so nothing new was saved. Read the record to see the current state. Repeating a call with the same `requestId` does not cause this: it returns the first result.",
    unique_violation: "A record with this value already exists.",
    unprocessable:
      "The data is valid, but a business rule rejects the change. `details.reason` names the rule.",
    unconfigured:
      "A setting this function needs is still empty. Set it up in the app first, then retry.",
    internal_error: "Unexpected server error. Retry later.",
    member_read_timeout: "A read on the server took too long and was stopped. Retry later.",
    rate_limited: "Too many requests. Wait as many seconds as the `Retry-After` header says.",
    rate_limit_unavailable:
      "The rate limiter is temporarily unavailable, so the request was refused. Retry shortly.",
    pat_rate_limited:
      "Too many calls with this token. Wait as many seconds as the `Retry-After` header says.",
  },
  listParameters: {
    changedSince: "Return only rows inserted or changed at or after this ISO 8601 time.",
    cursor: "Position from `nextCursor` of the previous page.",
    limit: "Rows per page, {default} by default, at most {max}.",
    search: "Full-text search across the searchable fields.",
    sort: "Field to sort by.",
    sortDirection: "`asc` or `desc`.",
    offset: "Number of rows to skip. Prefer `cursor` for paging.",
    totalCount: "Set `true` to also get `total`, the number of matching rows.",
    includeDeleted: "Set `true` to include deleted rows. Only for entities with soft delete.",
    onlyDeleted:
      "Set `true` to return only deleted rows. Only for entities with soft delete, not together with `includeDeleted`.",
    filter: "One field filter with `field`, `op` and `value`. `op` is one of {ops}.",
    filters: "Several field filters, each with `field`, `op` and `value`. `op` is one of {ops}.",
    namedFilter: "Name of a predefined filter of the entity, for example a work queue.",
    aggregate: "Returns aggregated values instead of rows.",
    fields:
      "Return only these stored fields. Rows then carry `id`, `version` and the named fields; derived fields are not computed. An unknown name fails with `unknown_field`.",
  },
} as const satisfies ApiDocsTexts;
