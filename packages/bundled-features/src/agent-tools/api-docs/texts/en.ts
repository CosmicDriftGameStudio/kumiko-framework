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
    "overview.endpoints.batch": "Runs several write calls together: either all or none.",
    "overview.endpoints.queryBatch":
      "Runs several reads in one call. Each is checked on its own and a failing one does not affect the others.",
    "overview.auth.heading": "Account",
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
      "Every record has a `version`. Calls with a field `version` take the one you read last. Calls without this field need none. If someone changed the record in between, the call fails with 409 `version_conflict`. Read the record again, check the change and send it with the new version.",
    "overview.lists.heading": "Lists",
    "overview.lists.intro": "Calls that end in `:list` return lists and accept these fields:",
    "overview.lists.columns": "Field | Type | Description",
    "overview.lists.response":
      "The response contains `rows` and `nextCursor`. For the next page send `nextCursor` as `cursor`. On the last page `nextCursor` is `null`.",
    "overview.batch.heading": "Batches",
    "overview.batch.body":
      "`POST /api/batch` takes `commands`, a list of `{ type, payload }` write calls. They run in one transaction: if one fails, none takes effect. The response then has `isSuccess: false`, the `error` and `failedIndex`, the position of the failed call counted from 0. `POST /api/query-batch` takes `queries`, a list of 1 to 50 read calls `{ type, payload }`. The response has `results` in the same order, each with `data` or `error`.",
    "overview.retry.heading": "Safe retries",
    "overview.retry.body":
      "Send a `requestId` with write and batch calls, any string that is unique per change. If the connection drops, send the same call with the same `requestId` again within {minutes} minutes: you get the first result and the change does not run twice.",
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
      "Without a choice the token has no access to an area. Otherwise there are two levels, “Read” and “Read and change”. The second also allows everything the first does. The name in code style is the one the token list shows.",
    "tokens.scopes.columns": "Area | Level | Calls",
    "tokens.rateLimit.heading": "Rate limit",
    "tokens.rateLimit":
      "This app allows {max} calls per token every {windowSeconds} seconds; the default is {defaultMax} per {defaultWindowSeconds}. Above that the API answers 429 `pat_rate_limited`.",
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
    "reference.answers.heading": "Fields in responses",
    "reference.answers.body":
      "A write call answers with `isSuccess: true`, a read call does not: check the HTTP status there. These fields appear in many responses:\n\n- `version`: counts the changes of a record. You send it back with calls that ask for it.\n- `insertedAt`, `modifiedAt`: when the record was created and last changed.\n- `insertedById`, `modifiedById`: the user who did it.\n- `changes`, `previous`: what this call changed, and the record before it.\n- `data.kind` with `save` or `delete`, `isNew`, `entityName`, `claimedFileRefIds` in the response of a write call: internal, you can ignore them.",
    "reference.noFields": "This call takes no fields.",
    "reference.exampleRequest": "Example call",
    "reference.exampleResponse": "Example response",
    "reference.status": "Status: {status}",
    "events.title": "Webhook events",
    "events.description": "Webhook events: when they are sent and what their payload contains.",
    "events.intro":
      "A webhook event tells your system that something changed. Every event has a name, a version and a payload.",
    "events.delivery.heading": "Delivery",
    "events.versions.heading": "Versions",
    "events.versions.body":
      "Every event has a version number of its own. It only goes up when a field is removed, renamed or changes its type. A new field keeps it. So ignore fields you do not know.",
    "events.list.heading": "Events",
    "events.version": "Version of the event",
    "events.fields.columns": "Field | Type | Always sent | Description",
    "events.list.intro":
      "Every event is listed with its fields and an example. Both show only the payload, without the delivery data.",
    "events.example": "Example of `data`",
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
    "reference.moreErrors": "Plus the errors of every call",
    "reference.everyCall.heading": "Errors of every call",
    "events.overview.columns": "Event | When it is sent | ID in `data`",
    "address.note":
      "Replace {baseUrl} in the examples with the address of your installation, and `$API_TOKEN` with your token.",
    "overview.token":
      "Create a token in {menuPath} with **{createLabel}**. The steps and the rights are explained under {tokensTitle}.",
    "overview.rights": "Your token needs these rights: {rights}.",
    "overview.failures.body":
      "A failed call answers with status 4xx or 5xx. With a 5xx the fault is on our side. `error.code` says why, for example:",
    "overview.noResponse":
      "No answer at all? Send the same write call again with the same `requestId` within {minutes} minutes, then nothing happens twice.",
    "overview.allErrors": "All error codes are listed under {tokensTitle}.",
    "tokens.create.warning":
      "The token stops working when you change your password or leave the account. For a program that runs permanently, create it with a user of its own.",
    "reference.requestId":
      "`requestId` is optional but recommended: use a new one for every call. If you get no answer, send the same call with the same `requestId` again within {minutes} minutes: you get the first result and nothing happens twice.",
    "reference.requestIdSecret":
      "The answer of this call holds something that is shown only once. So here you get the first result again for only {seconds} seconds.",
    "reference.listCall":
      "This call returns a list and takes the shared list fields, see {tokensTitle}.",
  },
  errorMeanings: {
    validation_error:
      "The payload does not match the call's fields. `details` names the fields. `unknown_field` only appears when the `fields` list of a list query names a field it cannot return. Otherwise an unknown key in `payload` is ignored without an error, in write calls too, so check the spelling.",
    unauthenticated: "No valid credentials were sent.",
    missing_token: "The `Authorization` header is missing.",
    invalid_token: "The token is unknown, revoked or expired.",
    ambiguous_auth: "The request carried both a session cookie and a token. Send only one.",
    access_denied:
      "The token lacks the right for this call, or the call only exists in the app. Each call names it in its line “Right”.",
    feature_disabled: "This function is switched off or not part of your plan.",
    not_found: "The record does not exist or you cannot see it.",
    conflict: "The change conflicts with the current state of the data.",
    version_conflict:
      "The record changed after you read it. Read it again and retry with the new `version`.",
    precondition_failed:
      "A field of the record no longer has the value the change expected. Read the record again and retry.",
    record_locked: "Another change holds a lock on the record. Retry shortly.",
    idempotent_replay:
      "An earlier call already saved this change, nothing was written twice. Treat it as a success. This is rare: if you repeat a call with the same `requestId`, you normally just get the first answer.",
    unique_violation: "A record with this value already exists.",
    unprocessable:
      "The data is valid, but a business rule rejects the change. `details.reason` names the rule.",
    unconfigured:
      "A setting this function needs is still empty. Set it up in the app first, then retry.",
    internal_error:
      "Unexpected server error. After a write call, first read whether the change arrived. If not, retry later.",
    member_read_timeout: "A read on the server took too long and was stopped. Retry later.",
    rate_limited: "Too many calls. Wait as many seconds as the `Retry-After` header says.",
    rate_limit_unavailable:
      "The rate limiter is temporarily unavailable, so the call was refused and nothing was changed. Retry shortly.",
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
    includeDeleted:
      "Set `true` to include deleted rows. Only works for records that can be restored.",
    onlyDeleted:
      "Set `true` to return only deleted rows. Only works for records that can be restored, and not together with `includeDeleted`.",
    filter: "One field filter with `field`, `op` and `value`. `op` is one of {ops}.",
    filters: "Several field filters, each with `field`, `op` and `value`. `op` is one of {ops}.",
    namedFilter: "Name of a filter the app ships.",
    aggregate:
      "Returns sums, averages or counts instead of single rows. `measures` is a list of up to 20 `{ field, kind }`, with `kind` one of `sum`, `avg`, `count`, `min` or `max`. The optional `groupBy` names the field to group by.",
    fields:
      "Return only these stored fields. Rows then carry `id`, `version` and the named fields; computed fields are missing. An unknown name fails with `unknown_field`.",
  },
} as const satisfies ApiDocsTexts;
