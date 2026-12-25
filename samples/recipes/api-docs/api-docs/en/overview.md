---
title: "Getting started"
description: "What you need and your first calls to the HTTP API."
---

Every call is a POST with a JSON body. `type` names the call, `payload` carries its fields.

## What you need

API tokens are included in every Helpdesk plan.

Replace `https://ticketing.example.com` in the examples with the address of your installation, and `$API_TOKEN` with your token.

Create a token in Settings › API tokens with **Create a new token**. The steps and the rights are explained under Token, errors and lists.

Your token needs these rights: Tickets (Read).

The token stops working when you change your password or leave the account. For a program that runs permanently, create it with a user of its own.

## Your first call

**Example request**

```bash
curl -X POST https://ticketing.example.com/api/query \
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

## When a call fails

A failed call answers with status 4xx or 5xx. `error.code` says why, for example:

```json
{
  "isSuccess": false,
  "error": {
    "code": "access_denied",
    "httpStatus": 403,
    "message": "..."
  }
}
```

| Code | HTTP status | Meaning |
| --- | --- | --- |
| `validation_error` | 400 | The payload does not match the call's fields. `details` names the fields. |
| `invalid_token` | 401 | The token is unknown, revoked or expired. |
| `missing_token` | 401 | The `Authorization` header is missing. |
| `access_denied` | 403 | The token lacks the right for this call, or this address does not accept tokens. |
| `pat_rate_limited` | 429 | Too many calls with this token. Wait as many seconds as the `Retry-After` header says. |

No answer at all? Send the same write call again with the same `requestId` within 60 seconds, then nothing happens twice.

All error codes are listed under Token, errors and lists.
