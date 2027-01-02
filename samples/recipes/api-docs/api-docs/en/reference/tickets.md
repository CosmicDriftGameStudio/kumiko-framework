---
title: "Tickets"
description: "Tickets: every call with its fields, an example and the possible errors."
---

Replace `https://ticketing.example.com` in the examples with the address of your installation, and `$API_TOKEN` with your token.

| What you want to do | Name in `type` |
| --- | --- |
| [Close ticket](#ticket-close) | `ticketing:write:ticket:close` |
| [Create ticket](#ticket-create) | `ticketing:write:ticket:create` |
| [Update ticket](#ticket-update) | `ticketing:write:ticket:update` |
| [Show ticket](#ticket-detail) | `ticketing:query:ticket:detail` |
| [List tickets](#ticket-list) | `ticketing:query:ticket:list` |

### ticket: close

**Close ticket**

Closes a ticket and records how it was resolved.

- Right: Tickets (Read and change)
- Address: `POST /api/write`
- `type`: `ticketing:write:ticket:close`

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | string (uuid) | yes | Ticket |
| `resolution` | string | yes | Resolution |

**Example call**

```bash
curl -X POST \
  https://ticketing.example.com/api/write \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:write:ticket:close",
  "requestId": "ticket-close-1",
  "payload": {
    "id": "00000000-0000-4000-8000-000000000001",
    "resolution": "Replaced the cartridge"
  }
}'
```

`requestId` is optional but recommended: use a new one for every call. If you get no answer, send the same call with the same `requestId` again within 15 minutes: you get the first result and nothing happens twice.

**Example response**

Status: 200

```json
{
  "isSuccess": true,
  "data": {
    "id": "00000000-0000-4000-8000-000000000001"
  }
}
```

**Possible errors**

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `validation_error` | 400 | The payload does not match the call's fields. `details` names the fields. `unknown_field` only appears when the `fields` list of a list query names a field it cannot return. Otherwise an unknown key in `payload` is ignored without an error, in write calls too, so check the spelling. |
| `not_found` | 404 | The record does not exist or you cannot see it. |
| `unprocessable` | 422 | The data is valid, but a business rule rejects the change. `details.reason` names the rule. |

[Plus the errors of every call](#errors-every-call)

[Fields in responses](#answer-fields)

### ticket: create

**Create ticket**

Opens a new ticket.

- Right: Tickets (Read and change)
- Address: `POST /api/write`
- `type`: `ticketing:write:ticket:create`

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `title` | string | yes | Title |
| `status` | "open" \| "closed" | no | Status |
| `priority` | "low" \| "normal" \| "high" | no | Priority |

**Example call**

```bash
curl -X POST \
  https://ticketing.example.com/api/write \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:write:ticket:create",
  "requestId": "ticket-create-1",
  "payload": {
    "title": "Printer is on fire",
    "priority": "high"
  }
}'
```

`requestId` is optional but recommended: use a new one for every call. If you get no answer, send the same call with the same `requestId` again within 15 minutes: you get the first result and nothing happens twice.

**Example response**

Status: 200

```json
{
  "isSuccess": true,
  "data": {
    "kind": "save",
    "id": "00000000-0000-4000-8000-000000000001",
    "data": {
      "id": "00000000-0000-4000-8000-000000000001",
      "tenantId": "00000000-0000-4000-8000-000000000002",
      "version": 1,
      "insertedAt": "2026-01-15T09:30:00.000Z",
      "modifiedAt": null,
      "insertedById": "00000000-0000-4000-8000-000000000003",
      "modifiedById": null,
      "title": "Printer is on fire",
      "status": "open",
      "priority": "high"
    },
    "changes": {
      "title": "Printer is on fire",
      "status": "open",
      "priority": "high"
    },
    "previous": {},
    "isNew": true,
    "entityName": "ticket"
  }
}
```

**Possible errors**

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `validation_error` | 400 | The payload does not match the call's fields. `details` names the fields. `unknown_field` only appears when the `fields` list of a list query names a field it cannot return. Otherwise an unknown key in `payload` is ignored without an error, in write calls too, so check the spelling. |

[Plus the errors of every call](#errors-every-call)

[Fields in responses](#answer-fields)

### ticket: update

**Update ticket**

Changes the title or the priority of a ticket.

- Right: Tickets (Read and change)
- Address: `POST /api/write`
- `type`: `ticketing:write:ticket:update`

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | string (uuid) | yes | Ticket ID |
| `version` | number | yes |  |
| `changes` | object | yes |  |
| `changes.title` | string | no | Title |
| `changes.status` | "open" \| "closed" | no | Status |
| `changes.priority` | "low" \| "normal" \| "high" | no | Priority |

**Example call**

```bash
curl -X POST \
  https://ticketing.example.com/api/write \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:write:ticket:update",
  "requestId": "ticket-update-1",
  "payload": {
    "id": "00000000-0000-4000-8000-000000000001",
    "version": 1,
    "changes": {
      "priority": "normal"
    }
  }
}'
```

`requestId` is optional but recommended: use a new one for every call. If you get no answer, send the same call with the same `requestId` again within 15 minutes: you get the first result and nothing happens twice.

**Example response**

Status: 200

```json
{
  "isSuccess": true,
  "data": {
    "kind": "save",
    "id": "00000000-0000-4000-8000-000000000001",
    "data": {
      "id": "00000000-0000-4000-8000-000000000001",
      "tenantId": "00000000-0000-4000-8000-000000000002",
      "version": 2,
      "insertedAt": "2026-01-15T09:30:00.000Z",
      "modifiedAt": "2026-01-15T09:30:00.000Z",
      "insertedById": "00000000-0000-4000-8000-000000000003",
      "modifiedById": "00000000-0000-4000-8000-000000000003",
      "title": "Printer is on fire",
      "status": "open",
      "priority": "normal"
    },
    "changes": {
      "priority": "normal"
    },
    "previous": {
      "id": "00000000-0000-4000-8000-000000000001",
      "tenantId": "00000000-0000-4000-8000-000000000002",
      "version": 1,
      "insertedAt": "2026-01-15T09:30:00.000Z",
      "modifiedAt": null,
      "insertedById": "00000000-0000-4000-8000-000000000003",
      "modifiedById": null,
      "title": "Printer is on fire",
      "status": "open",
      "priority": "high"
    },
    "isNew": false,
    "entityName": "ticket"
  }
}
```

**Possible errors**

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `validation_error` | 400 | The payload does not match the call's fields. `details` names the fields. `unknown_field` only appears when the `fields` list of a list query names a field it cannot return. Otherwise an unknown key in `payload` is ignored without an error, in write calls too, so check the spelling. |
| `not_found` | 404 | The record does not exist or you cannot see it. |
| `version_conflict` | 409 | The record changed after you read it. Read it again and retry with the new `version`. |
| `unprocessable` | 422 | The data is valid, but a business rule rejects the change. `details.reason` names the rule. |

[Plus the errors of every call](#errors-every-call)

[Fields in responses](#answer-fields)

### ticket: detail

**Show ticket**

Returns one ticket.

- Right: Tickets (Read)
- Address: `POST /api/query`
- `type`: `ticketing:query:ticket:detail`

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | string (uuid) | yes | Ticket ID |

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

**Example response**

Status: 200

```json
{
  "data": {
    "id": "00000000-0000-4000-8000-000000000001",
    "tenantId": "00000000-0000-4000-8000-000000000002",
    "version": 1,
    "insertedAt": "2026-01-15T09:30:00.000Z",
    "modifiedAt": null,
    "insertedById": "00000000-0000-4000-8000-000000000003",
    "modifiedById": null,
    "title": "Printer is on fire",
    "status": "open",
    "priority": "high"
  }
}
```

**Possible errors**

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `validation_error` | 400 | The payload does not match the call's fields. `details` names the fields. `unknown_field` only appears when the `fields` list of a list query names a field it cannot return. Otherwise an unknown key in `payload` is ignored without an error, in write calls too, so check the spelling. |
| `not_found` | 404 | The record does not exist or you cannot see it. |

[Plus the errors of every call](#errors-every-call)

[Fields in responses](#answer-fields)

### ticket: list

**List tickets**

Lists tickets, newest first.

- Right: Tickets (Read)
- Address: `POST /api/query`
- `type`: `ticketing:query:ticket:list`

This call returns a list and takes the shared list fields, see Token, errors and lists.

**Example call**

```bash
curl -X POST \
  https://ticketing.example.com/api/query \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
  "type": "ticketing:query:ticket:list",
  "payload": {}
}'
```

**Example response**

Status: 200

```json
{
  "data": {
    "rows": [
      {
        "id": "00000000-0000-4000-8000-000000000001",
        "tenantId": "00000000-0000-4000-8000-000000000002",
        "version": 1,
        "insertedAt": "2026-01-15T09:30:00.000Z",
        "modifiedAt": null,
        "insertedById": "00000000-0000-4000-8000-000000000003",
        "modifiedById": null,
        "title": "Printer is on fire",
        "status": "open",
        "priority": "high"
      }
    ],
    "nextCursor": null
  }
}
```

**Possible errors**

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `validation_error` | 400 | The payload does not match the call's fields. `details` names the fields. `unknown_field` only appears when the `fields` list of a list query names a field it cannot return. Otherwise an unknown key in `payload` is ignored without an error, in write calls too, so check the spelling. |

[Plus the errors of every call](#errors-every-call)

[Fields in responses](#answer-fields)

## Fields in responses

A write call answers with `isSuccess: true`, a read call does not: check the HTTP status there. These fields appear in many responses:

- `version`: counts the changes of a record. You send it back with calls that ask for it.
- `insertedAt`, `modifiedAt`: when the record was created and last changed.
- `insertedById`, `modifiedById`: the user who did it.
- `changes`, `previous`: what this call changed, and the record before it.
- `data.kind` with `save` or `delete`, `isNew`, `entityName`, `claimedFileRefIds` in the response of a write call: internal, you can ignore them.

## Errors of every call

A failed call answers with status 4xx or 5xx. With a 5xx the fault is on our side. `error.code` says why, for example:

**Example response**

```json
{
  "isSuccess": false,
  "error": {
    "code": "validation_error",
    "httpStatus": 400,
    "message": "...",
    "details": {
      "fields": [
        {
          "path": "title",
          "code": "invalid_type"
        }
      ]
    }
  }
}
```

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `invalid_token` | 401 | The token is unknown, revoked or expired. |
| `missing_token` | 401 | The `Authorization` header is missing. |
| `access_denied` | 403 | The token lacks the right for this call, or the call only exists in the app. Each call names it in its line “Right”. |
| `pat_rate_limited` | 429 | Too many calls with this token. Wait as many seconds as the `Retry-After` header says. |
